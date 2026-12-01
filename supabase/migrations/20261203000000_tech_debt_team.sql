-- Tech debt filed under a team's quarterly Tech Debt initiative ("FY27 Q4 Tech Debt (S(E)")
-- belongs to that team: the story's or epic's own team follows the initiative's. The app sets
-- it when it files the work; these triggers make every other route (panels, imports) agree.
create or replace function items_team_from_tech_debt() returns trigger language plpgsql set search_path = public as $$
declare t text;
begin
  if new.parent_project is not null then
    select team into t from projects where name = new.parent_project and sustain_quarter is not null and team is not null limit 1;
    if t is not null then new.team := t; end if;
  end if;
  return new;
end $$;
-- Runs after items_initiative_from_epic (triggers fire in name order), so a story that gets
-- its initiative from its epic also gets the team
drop trigger if exists items_team_from_tech_debt on items;
create trigger items_team_from_tech_debt before insert or update of parent_project, epic_id on items
  for each row execute function items_team_from_tech_debt();

create or replace function epics_team_from_tech_debt() returns trigger language plpgsql set search_path = public as $$
declare t text;
begin
  if new.project_id is not null then
    select team into t from projects where id = new.project_id and sustain_quarter is not null and team is not null;
    if t is not null then new.team := t; end if;
  end if;
  return new;
end $$;
drop trigger if exists epics_team_from_tech_debt on epics;
create trigger epics_team_from_tech_debt before insert or update of project_id on epics
  for each row execute function epics_team_from_tech_debt();

-- Open work already in a Tech Debt initiative takes its team
update items i set team = p.team from projects p
where p.name = i.parent_project and p.sustain_quarter is not null and p.team is not null and i.team is distinct from p.team
  and i.status not in ('Done','Killed','Will Not Implement','Won''t Do','Closed','Cancelled','Canceled','Resolved','Complete','Completed');
update epics e set team = p.team from projects p
where p.id = e.project_id and p.sustain_quarter is not null and p.team is not null and e.team is distinct from p.team
  and e.status not in ('Done','Killed','Will Not Implement','Won''t Do','Closed','Cancelled','Canceled','Resolved','Complete','Completed');
