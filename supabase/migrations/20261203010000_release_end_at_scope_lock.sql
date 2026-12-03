-- Work given a release is due by that release's scope lock. When a story's, bug's or epic's
-- release changes, its end date moves to the new release's lock if it ends after it, or still
-- has the old release's default end (its lock, its release date or the end of its month). An
-- earlier end of its own stays; undated work stays undated. Mirrors releaseEndFields in the app,
-- and covers changes made outside it (e.g. an epic following its latest story's release).
create or replace function release_end_at_scope_lock() returns trigger language plpgsql set search_path = public as $$
declare
  lk date; old_lock date; old_rel date; old_end date;
begin
  if new.release_month is not distinct from old.release_month or new.release_month is null or new.end_date is null then
    return new;
  end if;
  select scope_lock_date into lk from releases where month = new.release_month and not no_release;
  if lk is null then return new; end if;
  if old.release_month is not null then
    select scope_lock_date, release_date into old_lock, old_rel from releases where month = old.release_month;
    old_end := (date_trunc('month', to_date(old.release_month || '-01', 'YYYY-MM-DD')) + interval '1 month - 1 day')::date;
  end if;
  if new.end_date = lk then return new; end if;
  if new.end_date < lk and new.end_date is distinct from old_lock and new.end_date is distinct from old_rel and new.end_date is distinct from old_end then
    return new;
  end if;
  new.end_date := lk;
  if new.start_date is not null and new.start_date > lk then new.start_date := date_trunc('month', lk)::date; end if;
  return new;
end $$;
drop trigger if exists items_release_end_at_scope_lock on items;
create trigger items_release_end_at_scope_lock before update of release_month on items
  for each row execute function release_end_at_scope_lock();
drop trigger if exists epics_release_end_at_scope_lock on epics;
create trigger epics_release_end_at_scope_lock before update of release_month on epics
  for each row execute function release_end_at_scope_lock();

-- Open stories and bugs still carrying the old automatic end (their release's date or the end
-- of its month) end at the lock instead
update items i set end_date = r.scope_lock_date
from releases r
where r.month = i.release_month and not r.no_release and r.scope_lock_date is not null
  and i.end_date is not null and i.end_date > r.scope_lock_date
  and (i.end_date = r.release_date or i.end_date = (date_trunc('month', to_date(i.release_month || '-01', 'YYYY-MM-DD')) + interval '1 month - 1 day')::date)
  and i.status not in ('Done','Killed','Will Not Implement','Won''t Do','Closed','Cancelled','Canceled','Resolved','Complete','Completed');
-- …and one that now starts after its new end starts on the 1st of the lock's month
update items set start_date = date_trunc('month', end_date)::date
where start_date > end_date and release_month is not null
  and status not in ('Done','Killed','Will Not Implement','Won''t Do','Closed','Cancelled','Canceled','Resolved','Complete','Completed');
