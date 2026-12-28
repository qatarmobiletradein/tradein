-- =====================================================================
-- 20261228000100_technician_scope.sql
--
-- A technician may be placed at one partner, and one branch of it (owner request 2026-12-28):
-- no partner = all partners; a partner with no branch = all its branches. The API narrows the
-- technician's queues, search and records to that place. A branch always comes with its partner.
-- Relaxes a check only: existing rows keep their values.
-- =====================================================================

alter table public.app_users drop constraint if exists app_users_check1;
alter table public.app_users add constraint app_users_check1
  check (role is null
         or (role in ('VENDOR_ADMIN','VENDOR_MANAGER','VENDOR_STAFF') and vendor_id is not null)
         or (role in ('KIOSK_AGENT','KIOSK_ADMIN') and vendor_id is not null and branch_id is not null)
         or (role = 'TECHNICIAN' and (branch_id is null or vendor_id is not null))
         or (role in ('SUPER_ADMIN','QM_ADMIN','ACCOUNTANT','STOCK_MANAGER') and vendor_id is null and branch_id is null));
