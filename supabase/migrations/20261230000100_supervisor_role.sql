-- SUPERVISOR (owner request 2026-12-30): every branch. Sees the stock dashboard, the sales and stock reports with costs, the
-- fast and slow sellers and the movements; transfers stock between stores and counts it. Does not buy, change items or prices,
-- hand devices over, manage users or work at a counter. Not placed at a partner or a branch.
-- Apply as the database owner BEFORE deploying the API that grants the role. No existing account changes.
alter table public.app_users drop constraint if exists app_users_role_check;
alter table public.app_users add constraint app_users_role_check
  check (role in ('SUPER_ADMIN','QM_ADMIN','TECHNICIAN','ACCOUNTANT','VENDOR_ADMIN','VENDOR_MANAGER','VENDOR_STAFF','KIOSK_AGENT','KIOSK_ADMIN','STOCK_MANAGER','STORE_MANAGER','SUPERVISOR'));
alter table public.app_users drop constraint if exists app_users_check1;
alter table public.app_users add constraint app_users_check1
  check (role is null
         or (role in ('VENDOR_ADMIN','VENDOR_MANAGER','VENDOR_STAFF') and vendor_id is not null)
         or (role in ('KIOSK_AGENT','KIOSK_ADMIN') and vendor_id is not null and branch_id is not null)
         or (role = 'TECHNICIAN' and (branch_id is null or vendor_id is not null))
         or (role in ('SUPER_ADMIN','QM_ADMIN','ACCOUNTANT','STOCK_MANAGER','STORE_MANAGER','SUPERVISOR') and vendor_id is null and branch_id is null));
