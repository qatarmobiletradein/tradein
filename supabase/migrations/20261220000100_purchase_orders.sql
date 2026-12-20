-- =====================================================================
-- 20261220000100_purchase_orders.sql
--
-- Purchase orders for the kiosk stores (owner request 2026-12-20). The stock manager orders from a supplier
-- (DRAFT), sends the order (SENT, printed for the supplier), receives what arrives (PARTIAL, then RECEIVED:
-- only received quantities enter the store, each receipt a purchase), or closes what will not come (CLOSED /
-- CANCELLED, with a reason). Additive: nothing existing changes.
-- =====================================================================

create table if not exists public.kiosk_purchase_orders (
  id               text primary key,
  supplier         text not null check (length(btrim(supplier)) between 2 and 120),
  supplier_contact text,
  branch_id        text not null references public.branches (id),
  status           text not null default 'DRAFT' check (status in ('DRAFT','SENT','PARTIAL','RECEIVED','CLOSED','CANCELLED')),
  expected_date    date,
  note             text,
  total_cost       numeric(12,2) not null default 0 check (total_cost >= 0),
  created_by       text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  sent_at          timestamptz,
  sent_by          text,
  closed_at        timestamptz,
  close_reason     text
);
create index if not exists kiosk_purchase_orders_status_idx on public.kiosk_purchase_orders (status, created_at desc);
alter table public.kiosk_purchase_orders enable row level security;
revoke all on public.kiosk_purchase_orders from anon, authenticated;

create table if not exists public.kiosk_purchase_order_lines (
  po_id            text not null references public.kiosk_purchase_orders (id) on delete cascade,
  line_no          integer not null,
  stock_item_id    text not null references public.kiosk_stock_items (id),
  name             text not null,
  quantity         integer not null check (quantity > 0 and quantity <= 100000),
  received         integer not null default 0 check (received >= 0),
  unit_cost        numeric(12,2) check (unit_cost is null or unit_cost >= 0),
  primary key (po_id, line_no),
  check (received <= quantity)
);
alter table public.kiosk_purchase_order_lines enable row level security;
revoke all on public.kiosk_purchase_order_lines from anon, authenticated;

alter table public.kiosk_purchases add column if not exists po_id text references public.kiosk_purchase_orders (id);

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'qm_api') then
    grant select, insert, update, delete on public.kiosk_purchase_orders, public.kiosk_purchase_order_lines to qm_api;
  end if;
end $$;
