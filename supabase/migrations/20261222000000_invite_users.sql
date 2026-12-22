-- PerfectGame: invite-only users and per-person access
--
-- What it does
--   1. app_users: one row per person allowed into the app, with what they can see and edit
--      (access.tabs[tab] = 'hidden' | 'view' | 'edit', access.home, access.assistant).
--   2. invite_codes: one-time codes an admin creates; redeeming one creates the account.
--   3. redeem_invite(): the only way to get a new account. Public sign-ups stay off in
--      Supabase; this checks the code in the database and creates the sign-in itself.
--   4. Every existing sign-in (Casey's) becomes an admin with full access.
--
-- The app's data tables keep their signed_in_full_access policies: tab and view/edit limits
-- are enforced by the app (Casey's call, Dec 2026). Only the two new tables are locked down,
-- so an invited person can't read invites or change their own access.

begin;

create table if not exists public.app_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  name text,
  is_admin boolean not null default false,
  active boolean not null default true,
  access jsonb not null default '{}'::jsonb,
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.invite_codes (
  code text primary key,
  name text,
  access jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  used_by uuid references auth.users(id) on delete set null,
  used_email text,
  used_at timestamptz,
  revoked_at timestamptz
);

-- Is the signed-in person an active admin? (security definer so policies can call it)
create or replace function public.pg_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_users where user_id = auth.uid() and is_admin and active)
$$;

alter table public.app_users enable row level security;
create policy "own_row_or_admin_reads" on public.app_users
  for select to authenticated using (user_id = auth.uid() or public.pg_is_admin());
create policy "admin_writes" on public.app_users
  for all to authenticated using (public.pg_is_admin()) with check (public.pg_is_admin());

alter table public.invite_codes enable row level security;
create policy "admin_only" on public.invite_codes
  for all to authenticated using (public.pg_is_admin()) with check (public.pg_is_admin());

-- Keep at least one active admin, and lock out a switched-off person at sign-in
create or replace function public.app_users_guard() returns trigger
language plpgsql security definer set search_path = public, auth as $$
begin
  new.updated_at := now();
  if (old.is_admin and old.active) and not (new.is_admin and new.active)
     and not exists (select 1 from public.app_users where user_id <> old.user_id and is_admin and active) then
    raise exception 'You are the only admin. Make someone else an admin first.';
  end if;
  if old.active and not new.active then
    update auth.users set banned_until = 'infinity' where id = new.user_id;
    delete from auth.sessions where user_id = new.user_id;
  elsif new.active and not old.active then
    update auth.users set banned_until = null where id = new.user_id;
  end if;
  return new;
end $$;
create trigger app_users_guard before update on public.app_users
  for each row execute function public.app_users_guard();

create or replace function public.app_users_delete_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.is_admin and old.active
     and not exists (select 1 from public.app_users where user_id <> old.user_id and is_admin and active) then
    raise exception 'You are the only admin. Make someone else an admin first.';
  end if;
  return old;
end $$;
create trigger app_users_delete_guard before delete on public.app_users
  for each row execute function public.app_users_delete_guard();

-- Admin: create an invite and get its code (8 letters/digits, no look-alikes)
create or replace function public.create_invite(p_name text, p_access jsonb, p_days int default 7)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_code text; i int; b bytea;
begin
  if not public.pg_is_admin() then raise exception 'Only an admin can create invites.'; end if;
  loop
    b := gen_random_bytes(8); v_code := '';
    for i in 0..7 loop v_code := v_code || substr(alphabet, (get_byte(b, i) % length(alphabet)) + 1, 1); end loop;
    exit when not exists (select 1 from public.invite_codes where code = v_code);
  end loop;
  insert into public.invite_codes(code, name, access, created_by, expires_at)
  values (v_code, nullif(trim(p_name), ''), coalesce(p_access, '{}'::jsonb), auth.uid(),
          now() + make_interval(days => greatest(1, least(coalesce(p_days, 7), 90))));
  return v_code;
end $$;

-- Anyone with a valid code: create their account. Returns nothing; sign in afterwards.
create or replace function public.redeem_invite(p_code text, p_email text, p_password text)
returns void language plpgsql security definer set search_path = public, auth, extensions as $$
declare
  inv public.invite_codes%rowtype;
  v_email text := lower(trim(p_email));
  v_id uuid := gen_random_uuid();
begin
  select * into inv from public.invite_codes where code = upper(trim(p_code)) for update;
  if not found or inv.revoked_at is not null then raise exception 'That invite code isn''t valid.'; end if;
  if inv.used_at is not null then raise exception 'That invite code has already been used.'; end if;
  if inv.expires_at < now() then raise exception 'That invite code has expired. Ask for a new one.'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid email address.'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'Use a password of at least 8 characters.'; end if;
  if exists (select 1 from auth.users where lower(email) = v_email) then
    raise exception 'An account with that email already exists. Sign in instead.';
  end if;

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change,
    email_change_token_current, reauthentication_token, phone_change, phone_change_token, is_sso_user, is_anonymous)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
    crypt(p_password, gen_salt('bf', 10)), now(),
    '{"provider":"email","providers":["email"]}'::jsonb, '{"email_verified":true}'::jsonb, now(), now(),
    '', '', '', '', '', '', '', '', false, false);
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (v_id::text, v_id,
    jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true, 'phone_verified', false),
    'email', now(), now(), now());

  insert into public.app_users(user_id, email, name, access, invited_by)
  values (v_id, v_email, inv.name, inv.access, inv.created_by);
  update public.invite_codes set used_by = v_id, used_email = v_email, used_at = now() where code = inv.code;
end $$;

-- Admin: everyone with their last sign-in
create or replace function public.list_app_users()
returns table(user_id uuid, email text, name text, is_admin boolean, active boolean, access jsonb, created_at timestamptz, last_sign_in_at timestamptz)
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not public.pg_is_admin() then raise exception 'Only an admin can see users.'; end if;
  return query select a.user_id, a.email, a.name, a.is_admin, a.active, a.access, a.created_at, u.last_sign_in_at
    from public.app_users a join auth.users u on u.id = a.user_id order by a.is_admin desc, a.created_at;
end $$;

revoke all on function public.create_invite(text, jsonb, int) from public, anon;
revoke all on function public.list_app_users() from public, anon;
revoke all on function public.redeem_invite(text, text, text) from public;
grant execute on function public.create_invite(text, jsonb, int) to authenticated;
grant execute on function public.list_app_users() to authenticated;
grant execute on function public.redeem_invite(text, text, text) to anon, authenticated;
revoke all on function public.pg_is_admin() from public, anon;
grant execute on function public.pg_is_admin() to authenticated;
revoke all on function public.app_users_guard() from public, anon, authenticated;
revoke all on function public.app_users_delete_guard() from public, anon, authenticated;

-- Everyone who can sign in today is an admin with full access
insert into public.app_users(user_id, email, is_admin, access)
select id, coalesce(email, ''), true, '{}'::jsonb from auth.users
on conflict (user_id) do update set is_admin = true, active = true;

commit;
