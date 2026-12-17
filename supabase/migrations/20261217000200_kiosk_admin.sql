-- =====================================================================
-- 20261217000200_kiosk_admin.sql
--
-- Kiosk Management System (owner decision 2026-12-17): one admin per kiosk branch.
--
--   KIOSK_ADMIN   the admin of one kiosk: everything a kiosk agent does, plus the branch's kiosk staff and a
--                 value adjustment with a reason. Like a kiosk agent, it carries the partner and the branch that
--                 host the kiosk (both required).
--
-- Additive: no existing row changes.
-- =====================================================================

alter table public.app_users drop constraint if exists app_users_role_check;
alter table public.app_users add constraint app_users_role_check
  check (role in ('SUPER_ADMIN','QM_ADMIN','TECHNICIAN','ACCOUNTANT','VENDOR_ADMIN','VENDOR_MANAGER','VENDOR_STAFF','KIOSK_AGENT','KIOSK_ADMIN'));
alter table public.app_users drop constraint if exists app_users_check1;
alter table public.app_users add constraint app_users_check1
  check (role is null
         or (role in ('VENDOR_ADMIN','VENDOR_MANAGER','VENDOR_STAFF') and vendor_id is not null)
         or (role in ('KIOSK_AGENT','KIOSK_ADMIN') and vendor_id is not null and branch_id is not null)
         or (role in ('SUPER_ADMIN','QM_ADMIN','TECHNICIAN','ACCOUNTANT') and vendor_id is null and branch_id is null));
