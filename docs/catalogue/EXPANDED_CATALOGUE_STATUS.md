# Expanded catalogue (6 collections) — import status

Source: `QM_TradeIn_Catalogue_Expanded.xlsx` (134 candidate models). Applied 2026-12-06 to Supabase
(QM Trade-in Project) with `20261206-expanded-candidates.sql` (data only, one transaction).

| Collection | Models in DB | Visible to customers | Brands |
|---|---|---|---|
| Smartphones (Mobile Phones) | 64 (48 existing + 16 new) | 48 (existing only) | Apple, Samsung, Xiaomi, HONOR, OPPO |
| Tablets | 25 | 0 | Apple, Samsung, Huawei, Lenovo, Xiaomi |
| Laptops | 25 | 0 | Apple, HP, Lenovo, Dell, ASUS |
| Smartwatches | 20 | 0 | Apple, Samsung, Huawei, Garmin |
| Headphones & Earbuds | 25 | 0 | Apple, Samsung, Sony, JBL, Bose |
| Gaming Consoles | 14 | 0 | Sony, Microsoft, Nintendo |

- 9 phone rows already existed and were matched, not duplicated: iPhone 18 Pro Max, iPhone 18 Pro, iPhone Duo,
  iPhone Air, iPhone 17e, Galaxy Z Fold8, Galaxy Z Flip8, Galaxy S26 Ultra, Galaxy S26+. Their IDs, variants,
  prices and images are untouched.
- New: 5 categories (CAT-003…007), 14 brands (BRD-004…017, "Microsoft Xbox" stored as brand "Microsoft"),
  125 products (PRD-00051…00175). All **inactive** (hidden from customers and vendors' selection).
- Each new product's `notes` carry: seed key, provisional trade-in QAR (PILOT_UNAPPROVED, not an approved
  price), identifier policy (IMEI / IMEI_OR_SERIAL / SERIAL), reference configuration if given, and the source
  URL to verify.
- No variants, colours, images or master prices were created: the file's configurations were deliberately
  blank, specifications were not verified, and `master_prices` requires a variant. Nothing was invented.

## Why inactive
Web access is disabled for this organization, so release status, Qatar availability, specifications and official
images could not be verified or collected. Several candidates are not known released products (for example
Galaxy Z Fold8 Ultra, Xiaomi 18 series, MacBook Neo, MacBook Pro M6, fenix 9, Apple Watch Ultra 4 / Series 12,
Galaxy Buds4).

## Before a product is activated
1. Verify the model (release, Qatar availability, specifications) — delete or rename incorrect candidates.
2. Add the official image in the existing standard (1200×800 WebP, white background, `apps/web/catalog`,
   entry in `catalog/SOURCES.json`) or through Admin › Catalogue.
3. Add the real variants (storage / size) and colours.
4. Enter the approved price per variant (Admin › Pricing); the provisional value in `notes` is only a hint.
5. Activate the brand, the category and the product.
6. Non-phone collections: the trade-in flow currently requires a valid IMEI. Serial-number devices (laptops,
   audio, consoles, Wi-Fi tablets/watches) need the serial-number path and category inspection checklists before
   their collection is activated.
