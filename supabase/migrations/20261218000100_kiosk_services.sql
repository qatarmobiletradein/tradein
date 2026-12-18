-- =====================================================================
-- 20261218000100_kiosk_services.sql
--
-- Kiosk Management System, phase 2 (owner request 2026-12-18: "make them customizable"): the kiosk's
-- other two services, Repair and Screen protection, on one configurable catalogue.
--
--   kiosk_service_items   what the kiosk offers and for how much: a repair (e.g. "Screen replacement") or a
--                         screen-protection product. Configured, not coded: a platform admin manages items for
--                         every kiosk (branch_id null) or one kiosk; a kiosk admin manages the items of their own
--                         kiosk. price_editable lets the staff member set the price at the counter (a quote).
--   kiosk_orders          one job at the counter. A repair is a manual job card: the customer describes the problem
--                         (RECEIVED), the technician examines it and writes the diagnosis, the labour price and the
--                         spare parts from the kiosk's store at their prices (DIAGNOSED), the customer agrees and the
--                         parts leave the store (IN_PROGRESS), READY, DELIVERED (paid) — or CANCELLED. A screen-
--                         protection sale is COMPLETED at once (paid), or CANCELLED.
--   kiosk_order_lines     the items of an order, with the name and price frozen at the time of the order.
--
-- Additive, except trade_ins: a kiosk device that is not in the catalogue (see the end of this file).
-- =====================================================================

create table if not exists public.kiosk_service_items (
  id               text primary key,
  service          text not null check (service in ('REPAIR','SCREEN_PROTECTION')),
  name             text not null check (length(name) between 2 and 120),
  name_ar          text,
  category         text,
  description      text,
  price            numeric(12,2) not null default 0 check (price >= 0),
  price_editable   boolean not null default false,
  warranty_days    integer check (warranty_days is null or warranty_days between 0 and 3650),
  vendor_id        text references public.vendors (id),
  branch_id        text references public.branches (id),
  active           boolean not null default true,
  display_order    integer not null default 10,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  updated_by       text,
  check (branch_id is null or vendor_id is not null)
);
create index if not exists kiosk_service_items_service_idx on public.kiosk_service_items (service, active, display_order);
alter table public.kiosk_service_items enable row level security;
revoke all on public.kiosk_service_items from anon, authenticated;

create table if not exists public.kiosk_orders (
  id               text primary key,
  service          text not null check (service in ('REPAIR','SCREEN_PROTECTION')),
  vendor_id        text not null references public.vendors (id),
  branch_id        text not null references public.branches (id),
  customer_id      text not null references public.customers (id),
  customer_name    text,
  customer_phone   text,
  created_by_staff text not null references public.app_users (id),
  device           text,
  imei             text,
  status           text not null check (status in ('RECEIVED','DIAGNOSED','IN_PROGRESS','READY','DELIVERED','COMPLETED','CANCELLED')),
  complaint        text,
  diagnosis        text,
  diagnosed_by     text,
  diagnosed_at     timestamptz,
  labour_description text,
  labour_price     numeric(12,2) check (labour_price is null or labour_price >= 0),
  parts_taken      boolean not null default false,
  total            numeric(12,2) not null default 0 check (total >= 0),
  currency         text not null default 'QAR',
  payment_method   text check (payment_method is null or payment_method in ('CASH','CARD')),
  paid_at          timestamptz,
  notes            text,
  status_note      text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  completed_at     timestamptz,
  check ((service = 'REPAIR' and status in ('RECEIVED','DIAGNOSED','IN_PROGRESS','READY','DELIVERED','CANCELLED'))
      or (service = 'SCREEN_PROTECTION' and status in ('COMPLETED','CANCELLED'))),
  check (status not in ('DELIVERED','COMPLETED') or (payment_method is not null and paid_at is not null))
);
create index if not exists kiosk_orders_branch_idx on public.kiosk_orders (branch_id, service, created_at desc);
alter table public.kiosk_orders enable row level security;
revoke all on public.kiosk_orders from anon, authenticated;

create table if not exists public.kiosk_order_lines (
  order_id         text not null references public.kiosk_orders (id) on delete cascade,
  line_no          integer not null,
  kind             text not null default 'ITEM' check (kind in ('ITEM','LABOUR','PART')),
  item_id          text references public.kiosk_service_items (id),
  name             text not null,
  quantity         integer not null default 1 check (quantity between 1 and 99),
  unit_price       numeric(12,2) not null check (unit_price >= 0),
  line_total       numeric(12,2) not null check (line_total >= 0),
  warranty_days    integer,
  primary key (order_id, line_no)
);
alter table public.kiosk_order_lines enable row level security;
revoke all on public.kiosk_order_lines from anon, authenticated;

-- ---------------------------------------------------------------------
-- The kiosk's store (owner request 2026-12-18): one store per kiosk, in three sections:
--   RECEIVED_DEVICES  the trade-in devices received at the kiosk (read from trade_ins; no table)
--   SPARE_PARTS       parts for repairs
--   PROTECTION        screen protection and packaging
-- Stock items are configured like the service items (for every kiosk or one kiosk). A service item may draw on a
-- stock item: selling it, or receiving a repair that uses it, takes the quantity out of that kiosk's stock, and a
-- cancellation puts it back. Every change is a stock movement.
-- ---------------------------------------------------------------------
create table if not exists public.kiosk_stock_items (
  id               text primary key,
  section          text not null check (section in ('SPARE_PARTS','PROTECTION')),
  name             text not null check (length(name) between 2 and 120),
  sku              text,
  category         text,
  unit_cost        numeric(12,2) check (unit_cost is null or unit_cost >= 0),
  sell_price       numeric(12,2) not null default 0 check (sell_price >= 0),
  low_stock_level  integer not null default 0 check (low_stock_level >= 0),
  vendor_id        text references public.vendors (id),
  branch_id        text references public.branches (id),
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  updated_by       text,
  check (branch_id is null or vendor_id is not null)
);
alter table public.kiosk_stock_items enable row level security;
revoke all on public.kiosk_stock_items from anon, authenticated;

create table if not exists public.kiosk_stock_levels (
  branch_id        text not null references public.branches (id),
  stock_item_id    text not null references public.kiosk_stock_items (id),
  quantity         integer not null default 0,
  updated_at       timestamptz not null default now(),
  primary key (branch_id, stock_item_id)
);
alter table public.kiosk_stock_levels enable row level security;
revoke all on public.kiosk_stock_levels from anon, authenticated;

create table if not exists public.kiosk_stock_moves (
  id               bigserial primary key,
  branch_id        text not null references public.branches (id),
  stock_item_id    text not null references public.kiosk_stock_items (id),
  change           integer not null check (change <> 0),
  quantity_after   integer not null,
  reason           text not null check (reason in ('RECEIVED','SALE','REPAIR','CANCELLED','ADJUSTMENT')),
  order_id         text references public.kiosk_orders (id),
  note             text,
  created_by       text,
  created_at       timestamptz not null default now()
);
create index if not exists kiosk_stock_moves_branch_idx on public.kiosk_stock_moves (branch_id, created_at desc);
alter table public.kiosk_stock_moves enable row level security;
revoke all on public.kiosk_stock_moves from anon, authenticated;

alter table public.kiosk_service_items add column if not exists stock_item_id text references public.kiosk_stock_items (id);
alter table public.kiosk_order_lines add column if not exists stock_item_id text references public.kiosk_stock_items (id);

-- ---------------------------------------------------------------------
-- A kiosk trade-in for a device that is not in the catalogue (owner decisions 2026-12-17 and 2026-12-18): the kiosk
-- admin writes the device (brand, model, storage, colour) and its base price by hand. The inspection grades it as
-- usual and the value is the manual base price times the grade's percentage. Catalogue trade-ins are unchanged.
-- ---------------------------------------------------------------------
alter table public.trade_ins alter column product_id drop not null;
alter table public.trade_ins alter column variant_id drop not null;
alter table public.trade_ins add column if not exists manual_device boolean not null default false;
alter table public.trade_ins add column if not exists manual_base_price numeric(12,2) check (manual_base_price is null or manual_base_price >= 0);
alter table public.trade_ins drop constraint if exists trade_ins_manual_device_check;
alter table public.trade_ins add constraint trade_ins_manual_device_check
  check ((not manual_device and product_id is not null and variant_id is not null)
      or (manual_device and channel = 'KIOSK' and manual_base_price is not null and model_snapshot is not null));
alter table public.trade_ins drop constraint if exists trade_ins_pricing_source_check;
alter table public.trade_ins add constraint trade_ins_pricing_source_check check (pricing_source in ('VENDOR_OVERRIDE','MASTER','NONE','MANUAL'));

-- The API's runtime role (whoever runs this migration): the new tables and the movements' sequence.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'qm_api') then
    grant select, insert, update, delete on public.kiosk_service_items, public.kiosk_orders, public.kiosk_order_lines,
      public.kiosk_stock_items, public.kiosk_stock_levels, public.kiosk_stock_moves to qm_api;
    grant usage, select, update on sequence public.kiosk_stock_moves_id_seq to qm_api;
  end if;
end $$;
