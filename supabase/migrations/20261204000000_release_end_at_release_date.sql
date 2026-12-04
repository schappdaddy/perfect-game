-- Work isn't done until its release goes out, so work given a release ends on the release date
-- (not the scope lock, as 20261203010000 had it). Same rule as releaseEndFields in the app:
-- when a story's, bug's or epic's release changes, its end moves to the new release's date if it
-- ended after it, or still had the old release's default end (its date, its scope lock or the end
-- of its month). An earlier end of its own stays; undated work stays undated.
create or replace function release_end_at_scope_lock() returns trigger language plpgsql set search_path = public as $$
declare
  rd date; old_lock date; old_rel date; old_end date;
begin
  if new.release_month is not distinct from old.release_month or new.release_month is null or new.end_date is null then
    return new;
  end if;
  select release_date into rd from releases where month = new.release_month and not no_release;
  if rd is null then return new; end if;
  if old.release_month is not null then
    select scope_lock_date, release_date into old_lock, old_rel from releases where month = old.release_month;
    old_end := (date_trunc('month', to_date(old.release_month || '-01', 'YYYY-MM-DD')) + interval '1 month - 1 day')::date;
  end if;
  if new.end_date = rd then return new; end if;
  if new.end_date < rd and new.end_date is distinct from old_lock and new.end_date is distinct from old_rel and new.end_date is distinct from old_end then
    return new;
  end if;
  new.end_date := rd;
  if new.start_date is not null and new.start_date > rd then new.start_date := date_trunc('month', rd)::date; end if;
  return new;
end $$;

-- Open stories, bugs and epics that end on their release's scope lock end on its release date
update items i set end_date = r.release_date
from releases r
where r.month = i.release_month and not r.no_release and r.release_date is not null and r.scope_lock_date is not null
  and i.end_date = r.scope_lock_date
  and i.status not in ('Done','Killed','Will Not Implement','Won''t Do','Closed','Cancelled','Canceled','Resolved','Complete','Completed');
update epics e set end_date = r.release_date
from releases r
where r.month = e.release_month and not r.no_release and r.release_date is not null and r.scope_lock_date is not null
  and e.end_date = r.scope_lock_date
  and e.status not in ('Done','Killed','Will Not Implement','Won''t Do','Closed','Cancelled','Canceled','Resolved','Complete','Completed');
