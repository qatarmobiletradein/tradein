-- =====================================================================
-- 20261226000100_protection_replacement_price.sql
--
-- The replacement price is per protection product (owner's price list 2026-12-26): phone films 20 QAR, fold / flip,
-- tablet and laptop films 40 QAR. A product with no replacement price (tempered glass, camera lens) has no plan and
-- no warranty. Additive; the products already in the store keep the 20 QAR they had.
-- =====================================================================
alter table public.kiosk_stock_items add column if not exists replacement_price numeric(12,2) check (replacement_price is null or replacement_price >= 0);
update public.kiosk_stock_items s set replacement_price = 20
  from public.kiosk_stock_sections sec
 where sec.id = s.section and sec.kind = 'PROTECTION' and s.replacement_price is null;
