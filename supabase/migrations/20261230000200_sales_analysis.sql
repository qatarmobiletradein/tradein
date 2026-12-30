-- Sales analysis report (owner request 2026-12-30): sales, item cost, partner commission, gross profit.
--   * partner_sales_commissions: the share of the counter sales a partner keeps, per kind of sale and from a date, so that a
--     new rate does not change the reports of the past. Carrefour: 30 % of protection and packaging, 10 % of spare parts and
--     service. A partner without a row (Qatar Mobile's own branches) keeps nothing. Trade-ins keep their own commission_rules.
--   * kiosk_order_lines.unit_cost: the item's cost on the day it was sold; a later purchase price does not change it.
-- Apply as the database owner BEFORE deploying the API.
create table if not exists public.partner_sales_commissions (
  vendor_id      text not null references public.vendors (id),
  sale_group     text not null check (sale_group in ('PROTECTION','PARTS_SERVICE')),
  rate           numeric(7,6) not null check (rate >= 0 and rate <= 1),
  effective_from date not null,
  created_at     timestamptz not null default now(),
  primary key (vendor_id, sale_group, effective_from)
);
alter table public.partner_sales_commissions enable row level security;
revoke all on public.partner_sales_commissions from anon, authenticated;

insert into public.partner_sales_commissions (vendor_id, sale_group, rate, effective_from)
select v.id, x.sale_group, x.rate, date '2026-12-01'
  from public.vendors v cross join (values ('PROTECTION', 0.30), ('PARTS_SERVICE', 0.10)) as x (sale_group, rate)
 where lower(btrim(v.name)) = 'carrefour'
on conflict do nothing;

alter table public.kiosk_order_lines add column if not exists unit_cost numeric(12,2);
alter table public.kiosk_order_lines drop constraint if exists kiosk_order_lines_unit_cost_check;
alter table public.kiosk_order_lines add constraint kiosk_order_lines_unit_cost_check check (unit_cost is null or unit_cost >= 0);

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'qm_api') then
    grant select on public.partner_sales_commissions to qm_api;
  end if;
end $$;
