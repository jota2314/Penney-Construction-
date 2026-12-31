-- Schedule texts. Service role only: no policies on purpose.
-- What each person answered when Penney asked to text them. Only ever added to, so it stays proof.
create table if not exists public.schedule_text_consents (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default clock_timestamp(),
  person_key text not null,
  person_name text not null,
  phone text not null,
  answer text not null check (answer in ('yes', 'no', 'stop')),
  -- in_person, phone, text
  how text not null check (how in ('in_person', 'phone', 'text')),
  asked_on date not null,
  asked_by text not null,
  words text not null check (length(trim(words)) > 0),
  language text not null default 'English',
  script text not null,
  entered_by uuid
);
create index if not exists schedule_text_consents_phone_idx on public.schedule_text_consents (phone, created_at desc);
alter table public.schedule_text_consents enable row level security;

-- Every text in and out, written down before it goes.
create table if not exists public.schedule_texts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  way text not null check (way in ('in', 'out')),
  phone text not null,
  person_key text,
  body text not null,
  -- out: sending, sent, failed. in: new, working, done, failed
  status text not null,
  tries int not null default 0,
  -- Twilio's id. It can deliver the same text to us twice.
  sid text unique,
  detail text
);
create index if not exists schedule_texts_phone_idx on public.schedule_texts (phone, created_at desc);
alter table public.schedule_texts enable row level security;
