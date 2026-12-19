-- =====================================================================
-- 20261219000200_stock_manager.sql
--
-- Kiosk stores under one stock manager (owner request 2026-12-19):
--   * STOCK_MANAGER — Qatar Mobile's stock manager. Only this role (and the platform owner) changes stock: buys
--     (new items, or more of an item), transfers between stores, counts, and hands received devices over to Qatar
--     Mobile. Kiosks only see their stock; a sale or a repair takes from it.
--   * kiosk_stores    a store per branch, added by the stock manager for any branch.
--   * kiosk_stock_sections  the store's sections (Spare parts, Protection and packaging, and more as needed).
--   * spare parts carry a brand and a collection (the catalogue's device types).
--   * kiosk_purchases / kiosk_transfers  the documents behind stock moving in or between stores.
--   * screen protection: the customer pays at the Carrefour POS first (AWAITING_PAYMENT), then the kiosk fits it;
--     a protection plan gives the same IMEI three replacements within a year at a reduced price.
-- Additive: existing rows keep their values.
-- =====================================================================

alter table public.app_users drop constraint if exists app_users_role_check;
alter table public.app_users add constraint app_users_role_check
  check (role in ('SUPER_ADMIN','QM_ADMIN','TECHNICIAN','ACCOUNTANT','VENDOR_ADMIN','VENDOR_MANAGER','VENDOR_STAFF','KIOSK_AGENT','KIOSK_ADMIN','STOCK_MANAGER'));
alter table public.app_users drop constraint if exists app_users_check1;
alter table public.app_users add constraint app_users_check1
  check (role is null
         or (role in ('VENDOR_ADMIN','VENDOR_MANAGER','VENDOR_STAFF') and vendor_id is not null)
         or (role in ('KIOSK_AGENT','KIOSK_ADMIN') and vendor_id is not null and branch_id is not null)
         or (role in ('SUPER_ADMIN','QM_ADMIN','TECHNICIAN','ACCOUNTANT','STOCK_MANAGER') and vendor_id is null and branch_id is null));

create table if not exists public.kiosk_stores (
  branch_id        text primary key references public.branches (id),
  name             text not null check (length(name) between 2 and 120),
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  created_by       text
);
alter table public.kiosk_stores enable row level security;
revoke all on public.kiosk_stores from anon, authenticated;
-- Every branch that already runs a kiosk, or already holds stock, has a store.
insert into public.kiosk_stores (branch_id, name)
select b.id, b.name || ' store' from public.branches b
 where exists (select 1 from public.app_users u where u.branch_id = b.id and u.role in ('KIOSK_AGENT','KIOSK_ADMIN'))
    or exists (select 1 from public.kiosk_stock_levels l where l.branch_id = b.id)
on conflict (branch_id) do nothing;

create table if not exists public.kiosk_stock_sections (
  id               text primary key,
  name             text not null check (length(name) between 2 and 80),
  kind             text not null check (kind in ('SPARE_PARTS','PROTECTION','OTHER')),
  display_order    integer not null default 10,
  active           boolean not null default true,
  created_at       timestamptz not null default now()
);
alter table public.kiosk_stock_sections enable row level security;
revoke all on public.kiosk_stock_sections from anon, authenticated;
insert into public.kiosk_stock_sections (id, name, kind, display_order) values
  ('SPARE_PARTS', 'Spare parts', 'SPARE_PARTS', 1), ('PROTECTION', 'Protection and packaging', 'PROTECTION', 2)
on conflict (id) do nothing;

alter table public.kiosk_stock_items drop constraint if exists kiosk_stock_items_section_check;
alter table public.kiosk_stock_items drop constraint if exists kiosk_stock_items_section_fkey;
alter table public.kiosk_stock_items add constraint kiosk_stock_items_section_fkey foreign key (section) references public.kiosk_stock_sections (id);
alter table public.kiosk_stock_items add column if not exists brand_id text references public.brands (id);
alter table public.kiosk_stock_items add column if not exists collection text
  check (collection is null or collection in ('SMARTPHONE','TABLET','WATCH','LAPTOP','AUDIO','OTHER'));
alter table public.kiosk_stock_items add column if not exists model text;
create unique index if not exists kiosk_stock_items_sku_key on public.kiosk_stock_items (lower(sku)) where sku is not null and sku <> '';

alter table public.kiosk_stock_moves drop constraint if exists kiosk_stock_moves_reason_check;
alter table public.kiosk_stock_moves add constraint kiosk_stock_moves_reason_check
  check (reason in ('RECEIVED','SALE','REPAIR','CANCELLED','ADJUSTMENT','PURCHASE','TRANSFER_OUT','TRANSFER_IN','COUNT'));
alter table public.kiosk_stock_moves add column if not exists ref_id text;

create table if not exists public.kiosk_purchases (
  id               text primary key,
  branch_id        text not null references public.branches (id),
  supplier         text,
  reference        text,
  note             text,
  total_cost       numeric(12,2) not null default 0 check (total_cost >= 0),
  lines            jsonb not null default '[]'::jsonb,
  created_by       text,
  created_at       timestamptz not null default now()
);
alter table public.kiosk_purchases enable row level security;
revoke all on public.kiosk_purchases from anon, authenticated;

create table if not exists public.kiosk_transfers (
  id               text primary key,
  from_branch_id   text not null references public.branches (id),
  to_branch_id     text not null references public.branches (id),
  note             text,
  lines            jsonb not null default '[]'::jsonb,
  created_by       text,
  created_at       timestamptz not null default now(),
  check (from_branch_id <> to_branch_id)
);
alter table public.kiosk_transfers enable row level security;
revoke all on public.kiosk_transfers from anon, authenticated;

-- Screen protection paid at the Carrefour POS first.
alter table public.kiosk_orders drop constraint if exists kiosk_orders_status_check;
alter table public.kiosk_orders add constraint kiosk_orders_status_check
  check (status in ('RECEIVED','DIAGNOSED','IN_PROGRESS','READY','DELIVERED','AWAITING_PAYMENT','COMPLETED','CANCELLED'));
alter table public.kiosk_orders drop constraint if exists kiosk_orders_check;
alter table public.kiosk_orders add constraint kiosk_orders_check
  check ((service = 'REPAIR' and status in ('RECEIVED','DIAGNOSED','IN_PROGRESS','READY','DELIVERED','CANCELLED'))
      or (service = 'SCREEN_PROTECTION' and status in ('AWAITING_PAYMENT','COMPLETED','CANCELLED')));
alter table public.kiosk_orders add column if not exists stock_item_id text references public.kiosk_stock_items (id);
alter table public.kiosk_orders add column if not exists product_id text references public.products (id);
alter table public.kiosk_orders add column if not exists plan_id text;
alter table public.kiosk_orders add column if not exists replacement boolean not null default false;

create table if not exists public.kiosk_protection_plans (
  id                    text primary key,
  customer_id           text not null references public.customers (id),
  imei                  text not null,
  device                text,
  stock_item_id         text references public.kiosk_stock_items (id),
  first_order_id        text references public.kiosk_orders (id),
  branch_id             text references public.branches (id),
  starts_at             timestamptz not null default now(),
  expires_at            timestamptz not null,
  replacements_allowed  integer not null default 3 check (replacements_allowed between 0 and 20),
  replacements_used     integer not null default 0 check (replacements_used >= 0),
  replacement_price     numeric(12,2) not null default 20 check (replacement_price >= 0),
  created_at            timestamptz not null default now(),
  check (replacements_used <= replacements_allowed)
);
create index if not exists kiosk_protection_plans_imei_idx on public.kiosk_protection_plans (imei, expires_at desc);
alter table public.kiosk_protection_plans enable row level security;
revoke all on public.kiosk_protection_plans from anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'qm_api') then
    grant select, insert, update, delete on public.kiosk_stores, public.kiosk_stock_sections, public.kiosk_purchases,
      public.kiosk_transfers, public.kiosk_protection_plans to qm_api;
  end if;
end $$;
