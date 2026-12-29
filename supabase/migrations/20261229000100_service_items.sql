-- Service items and the internal remark (owner request 2026-12-29).
--   * A section "Service" whose items have no quantity: they are never purchased, counted or moved, only billed.
--     It starts with one item, "Service", for a repair that is a service or a diagnosis only.
--   * kiosk_orders.remark: a note for Qatar Mobile only. It is never printed.
alter table public.kiosk_stock_sections drop constraint if exists kiosk_stock_sections_kind_check;
alter table public.kiosk_stock_sections add constraint kiosk_stock_sections_kind_check
  check (kind in ('SPARE_PARTS','PROTECTION','OTHER','SERVICE'));

insert into public.kiosk_stock_sections (id, name, kind, display_order, pos_code, pos_name)
values ('SERVICE', 'Service', 'SERVICE', 3, '2000011095666', 'QM Electronic Repair Service')
on conflict (id) do nothing;

insert into public.kiosk_stock_items (id, section, name, sku, sell_price, low_stock_level, active, updated_by)
select 'KST-SERVICE', 'SERVICE', 'Service', 'SERVICE', 0, 0, true, 'System'
 where not exists (select 1 from public.kiosk_stock_items where id = 'KST-SERVICE' or lower(sku) = 'service');

alter table public.kiosk_orders add column if not exists remark text;
alter table public.kiosk_orders drop constraint if exists kiosk_orders_remark_check;
alter table public.kiosk_orders add constraint kiosk_orders_remark_check check (remark is null or length(remark) <= 1000);
comment on column public.kiosk_orders.remark is 'Internal remark, never printed or shown to the customer';
