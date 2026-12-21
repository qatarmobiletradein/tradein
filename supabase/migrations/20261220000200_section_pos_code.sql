-- =====================================================================
-- 20261220000200_section_pos_code.sql
--
-- The Carrefour POS item of a store section (owner request 2026-12-20): every product of the section is sold at the
-- Carrefour checkout under this one barcode (screen protection: 2000011095659 "QM Screen protection"). Printed on the
-- payment slip for the cashier. Additive.
-- =====================================================================
alter table public.kiosk_stock_sections add column if not exists pos_code text check (pos_code is null or pos_code ~ '^[0-9]{8,14}$');
alter table public.kiosk_stock_sections add column if not exists pos_name text;
update public.kiosk_stock_sections set pos_code = '2000011095659', pos_name = 'QM Screen protection' where id = 'PROTECTION' and pos_code is null;

-- Purchase order lines carry the selling price the stock manager sets (owner request 2026-12-20): applied to the item on receipt.
alter table public.kiosk_purchase_order_lines add column if not exists sell_price numeric(12,2) check (sell_price is null or sell_price >= 0);
