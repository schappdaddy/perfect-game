-- Epics can be placed in a sprint, like stories (a team may track only epics)
alter table epics add column if not exists sprint_id uuid references sprints(id) on delete set null;
create index if not exists epics_sprint_id_idx on epics(sprint_id);
