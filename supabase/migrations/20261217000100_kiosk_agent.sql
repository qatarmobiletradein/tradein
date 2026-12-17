-- =====================================================================
-- 20261217000100_kiosk_agent.sql
--
-- Kiosk Management System, phase 1 (owner approval 2026-12-17): Qatar Mobile kiosks inside partner stores.
--
--   KIOSK_AGENT          a Qatar Mobile employee at a kiosk. Carries the partner and the branch that host the
--                        kiosk (both required); works only there. Managed by platform admins only.
--   trade_ins.channel    where the trade-in was started: ONLINE (the website and the customer portal, as
--                        before) or KIOSK (entered by a kiosk agent for the customer at the counter).
--   trade_ins.created_by_staff  the kiosk agent who entered it (null for online trade-ins).
--
-- Additive: existing rows keep their meaning (channel defaults to ONLINE); no existing role changes.
-- =====================================================================

alter table public.app_users drop constraint if exists app_users_role_check;
alter table public.app_users add constraint app_users_role_check
  check (role in ('SUPER_ADMIN','QM_ADMIN','TECHNICIAN','ACCOUNTANT','VENDOR_ADMIN','VENDOR_MANAGER','VENDOR_STAFF','KIOSK_AGENT'));
alter table public.app_users drop constraint if exists app_users_check1;
alter table public.app_users add constraint app_users_check1
  check (role is null
         or (role in ('VENDOR_ADMIN','VENDOR_MANAGER','VENDOR_STAFF') and vendor_id is not null)
         or (role = 'KIOSK_AGENT' and vendor_id is not null and branch_id is not null)
         or (role in ('SUPER_ADMIN','QM_ADMIN','TECHNICIAN','ACCOUNTANT') and vendor_id is null and branch_id is null));

alter table public.trade_ins add column if not exists channel text not null default 'ONLINE';
alter table public.trade_ins drop constraint if exists trade_ins_channel_check;
alter table public.trade_ins add constraint trade_ins_channel_check check (channel in ('ONLINE','KIOSK'));
alter table public.trade_ins add column if not exists created_by_staff text references public.app_users (id);
alter table public.trade_ins drop constraint if exists trade_ins_kiosk_staff_check;
alter table public.trade_ins add constraint trade_ins_kiosk_staff_check
  check (channel = 'ONLINE' or created_by_staff is not null);
create index if not exists trade_ins_channel_branch_idx on public.trade_ins (channel, branch_id, created_at desc);
