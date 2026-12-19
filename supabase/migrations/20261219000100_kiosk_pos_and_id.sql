-- Kiosk at Carrefour (owner request 2026-12-19, Repair Acknowledgement – Carrefour, clause 04 and 08):
--   * at a Carrefour kiosk the customer pays at Carrefour's (MAF) POS counter; Qatar Mobile staff take no money.
--     The kiosk records PARTNER_POS and the POS receipt number.
--   * a trade-in at the kiosk records the customer's QID / passport number and their consent to the personal-data terms.
alter table public.kiosk_orders drop constraint if exists kiosk_orders_payment_method_check;
alter table public.kiosk_orders add constraint kiosk_orders_payment_method_check
  check (payment_method is null or payment_method in ('CASH','CARD','PARTNER_POS'));
alter table public.kiosk_orders add column if not exists payment_reference text
  check (payment_reference is null or length(payment_reference) between 1 and 60);

alter table public.trade_ins add column if not exists customer_id_document text
  check (customer_id_document is null or length(customer_id_document) between 5 and 30);
alter table public.trade_ins add column if not exists data_consent_at timestamptz;
