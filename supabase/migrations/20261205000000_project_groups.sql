-- Groups on the main roadmap: initiatives that run together share a group name, as they can in a
-- strategy (strategy_items.group_name). Promoting a strategy copies its groups here; syncing a
-- strategy from the main roadmap copies them back.
alter table projects add column if not exists group_name text;

-- Start from the promoted strategy's groups
update projects p set group_name = si.group_name
from strategy_items si
where si.item_type = 'project' and si.item_id = p.id and si.group_name is not null
  and si.strategy_id = (select id from strategies where promoted_at is not null order by promoted_at desc limit 1)
  and p.group_name is null;
