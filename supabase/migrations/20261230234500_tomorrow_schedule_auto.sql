-- The evening agent now writes the Job Board itself. These are the rows it
-- wrote for that job and day, so a second pass replaces its own work and
-- never touches what the office put there.
alter table public.schedule_checkins
  add column if not exists board_phase_ids uuid[] not null default '{}'::uuid[];
