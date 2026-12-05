-- The intake ticket in Jira Product Discovery, separate from the delivery Jira issue (jira_url)
alter table projects add column if not exists jpd_url text;
alter table epics add column if not exists jpd_url text;
alter table items add column if not exists jpd_url text;
