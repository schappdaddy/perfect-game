-- Key dates: company-level milestones that aren't part of one project (e.g. a flagship store
-- opening). Shared: they show on every strategy and on the main Roadmap.
create table if not exists key_dates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  date date not null,
  color text not null default '#B07CE0',
  note text,
  created_at timestamptz not null default now()
);
-- Which initiatives drive toward a key date. Each strategy keeps its own links
-- (strategy_id null = main roadmap).
create table if not exists key_date_links (
  id uuid primary key default gen_random_uuid(),
  key_date_id uuid not null references key_dates(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  strategy_id uuid references strategies(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique nulls not distinct (key_date_id, project_id, strategy_id)
);
create index if not exists key_date_links_strategy_idx on key_date_links(strategy_id);
