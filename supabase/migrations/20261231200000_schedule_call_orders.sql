-- What the people who run jobs may have the phone agent do on a call, and what they asked for.
alter table public.schedule_calls add column if not exists can_do jsonb;
alter table public.schedule_calls add column if not exists orders jsonb not null default '[]'::jsonb;
