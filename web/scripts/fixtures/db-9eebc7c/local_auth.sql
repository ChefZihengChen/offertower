-- The one local user. schema.sql's per-user tables point at auth.users(id); the app makes the single row on first use
-- (web/src/lib/auth.ts). There are no passwords and no sign-in: the app only listens on this computer.
create schema if not exists auth;
create table if not exists auth.users (
  id          uuid primary key default gen_random_uuid(),
  email       text unique not null,
  created_at  timestamptz not null default now()
);
alter table auth.users drop column if exists pw_hash;
