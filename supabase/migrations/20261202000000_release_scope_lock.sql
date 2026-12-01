-- Scope lock: the date by which everything in a release must be ready to release.
-- Work that isn't ready by then moves to the next release. Defaults in the app to two
-- weeks before the release date.
alter table releases add column if not exists scope_lock_date date;
