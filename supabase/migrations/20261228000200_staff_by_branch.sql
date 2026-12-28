-- =====================================================================
-- 20261228000200_staff_by_branch.sql
--
-- Staff are created centrally (owner decision 2026-12-28): no admin account per branch any more.
--
--   STORE_MANAGER      new role: every branch. Creates counter staff, and does the manager-only work at a counter
--                      (value change, unlisted device, repair price, cancelling a completed sale, services). Not placed
--                      at a branch: working_branch_id is the branch they chose to work at.
--   TECHNICIAN         may now be placed at a branch, and then sees that branch's work only. Technicians without a
--                      branch keep seeing every branch (of their partner, when they have one) until one is assigned.
--                      Same rule as 20261228000100_technician_scope, already applied to the live database.
--   KIOSK_ADMIN        existing accounts become normal staff (KIOSK_AGENT): same username, password and branch.
--
-- Apply BEFORE deploying the API that reads working_branch_id. The previous API keeps working after it.
-- =====================================================================

alter table public.app_users add column if not exists working_branch_id text references public.branches (id);

alter table public.app_users drop constraint if exists app_users_role_check;
alter table public.app_users add constraint app_users_role_check
  check (role in ('SUPER_ADMIN','QM_ADMIN','TECHNICIAN','ACCOUNTANT','VENDOR_ADMIN','VENDOR_MANAGER','VENDOR_STAFF','KIOSK_AGENT','KIOSK_ADMIN','STOCK_MANAGER','STORE_MANAGER'));
alter table public.app_users drop constraint if exists app_users_check1;
alter table public.app_users add constraint app_users_check1
  check (role is null
         or (role in ('VENDOR_ADMIN','VENDOR_MANAGER','VENDOR_STAFF') and vendor_id is not null)
         or (role in ('KIOSK_AGENT','KIOSK_ADMIN') and vendor_id is not null and branch_id is not null)
         or (role = 'TECHNICIAN' and (branch_id is null or vendor_id is not null))
         or (role in ('SUPER_ADMIN','QM_ADMIN','ACCOUNTANT','STOCK_MANAGER','STORE_MANAGER') and vendor_id is null and branch_id is null));

-- The branch admins become normal staff; each change is in the audit trail and ends their open sessions.
with moved as (
  update public.app_users set role = 'KIOSK_AGENT', auth_valid_after = now()
   where role = 'KIOSK_ADMIN' returning id, vendor_id
)
insert into public.audit_logs (actor_name, action, object_type, object_id, vendor_id, old_value, new_value, details)
select 'system', 'ROLE_CHANGED', 'USER', id, vendor_id, to_jsonb('KIOSK_ADMIN'::text), to_jsonb('KIOSK_AGENT'::text),
       '{"reason":"No admin per branch (owner decision 2026-12-28)"}'::jsonb
  from moved;

-- ---------------------------------------------------------------------
-- RLS (backstop; the API enforces the same): a technician placed at a branch reads that branch only.
-- ---------------------------------------------------------------------
create or replace function app.technician_sees(p_vendor_id text, p_branch_id text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select app.is_technician()
     and ((app.staff_row()).vendor_id is null or p_vendor_id = (app.staff_row()).vendor_id)
     and ((app.staff_row()).branch_id is null or p_branch_id = (app.staff_row()).branch_id)
$$;
create or replace function app.technician_sees_trade_in(p_trade_in_id text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select app.is_technician()
     and ((app.staff_row()).vendor_id is null
          or exists (select 1 from public.trade_ins t where t.id = p_trade_in_id and app.technician_sees(t.vendor_id, t.branch_id)))
$$;
grant execute on function app.technician_sees(text, text) to authenticated;
grant execute on function app.technician_sees_trade_in(text) to authenticated;

alter policy trade_ins_read on public.trade_ins
  using (app.is_platform_admin() or app.technician_sees(vendor_id, branch_id)
         or app.in_partner_scope(vendor_id, branch_id) or customer_id = app.current_customer_id());
alter policy inspections_read on public.inspections
  using (app.is_platform_admin() or app.technician_sees_trade_in(trade_in_id));
alter policy inspection_photos_read on public.inspection_photos
  using (app.is_platform_admin() or app.technician_sees_trade_in(trade_in_id));
alter policy notifications_read on public.notifications
  using (
    case audience_type
      when 'CUSTOMER' then audience_id = app.current_customer_id()
      when 'USER'     then audience_id = app.current_user_id()
      when 'PLATFORM' then app.is_platform_admin() or (entity_type = 'TRADEIN' and app.technician_sees_trade_in(entity_id))
      when 'VENDOR'   then app.is_platform_admin()
                        or (entity_type = 'TRADEIN' and app.technician_sees_trade_in(entity_id))
                        or (audience_id = app.partner_id()
                            and (app.partner_branch_id() is null
                                 or branch_id = app.partner_branch_id()))
      else false
    end
  );
