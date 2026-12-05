-- Intake stage on epics and on stories and bugs too: not everything that comes in through intake is
-- an initiative. Same stages (intake_stages); changes logged in readiness_log (gate 'intake') with
-- entity_type 'epic' or 'item'.
alter table epics add column if not exists intake_stage_id uuid references intake_stages(id) on delete set null;
alter table items add column if not exists intake_stage_id uuid references intake_stages(id) on delete set null;
