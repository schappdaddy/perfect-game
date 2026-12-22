-- PerfectGame: ROLLBACK for 20261222000000_invite_users.sql. Removes users, invites and their
-- functions. Accounts created from invites stay in Supabase Auth; delete them there if wanted.
begin;
drop function if exists public.redeem_invite(text, text, text);
drop function if exists public.create_invite(text, jsonb, int);
drop function if exists public.list_app_users();
drop table if exists public.invite_codes;
drop table if exists public.app_users;
drop function if exists public.app_users_guard();
drop function if exists public.app_users_delete_guard();
drop function if exists public.pg_is_admin();
commit;
