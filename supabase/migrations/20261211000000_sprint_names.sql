-- Optional custom sprint name; blank/null falls back to the auto label ("Sprint 6")
alter table sprints add column if not exists name text;
