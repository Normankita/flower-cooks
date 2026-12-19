-- Small switches the cook controls from the Settings page (e.g. the automatic evening payment reminder).
-- A missing row means "use the default", so nothing breaks before the first change.
create table app_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
alter table app_settings enable row level security;