-- =====================================================================
-- 20261216000100_staff_username.sql
--
-- Staff usernames (owner request 2026-12-16): a member of staff without an email address of their own
-- (the branch technicians share one mailbox) signs in with a username and a password.
--
--   app_users.username  lower-case letters, digits, dot, dash, underscore; 3-32 characters; unique.
--                       Optional: staff with a work email keep signing in with it (and may also have a
--                       username). A person with neither cannot sign in by password.
--
-- The Supabase Auth user of a username-only person carries an internal address, <username>@staff.qmtradein.com,
-- that is never mailed (no password reset by e-mail: the administrator sets the password).
-- Additive and nullable: nothing existing changes.
-- =====================================================================

alter table public.app_users add column if not exists username text;
alter table public.app_users drop constraint if exists app_users_username_format;
alter table public.app_users add constraint app_users_username_format
  check (username is null or username ~ '^[a-z0-9][a-z0-9._-]{2,31}$');
create unique index if not exists app_users_username_key on public.app_users (username) where username is not null;
