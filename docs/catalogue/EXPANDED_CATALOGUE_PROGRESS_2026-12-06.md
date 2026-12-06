# Expanded catalogue — completion progress (2026-12-06)

Images: official manufacturer renders (or Qatar Mobile's own product images where the owner asked), normalised in the
browser to the existing standard — 1200x800 WebP, transparent background (white on the cards), device height 672px
(64px top/bottom margin), centred; very wide devices fit a 40px side margin instead. Stored in Supabase Storage
`catalog-media/products/expanded-<id>/` (same bucket Admin > Catalogue uploads use); `QM_STORAGE_ORIGIN` already
allows it in the web CSP.

Prices: every new variant got an active master price equal to the file's provisional low value
(notes: "PILOT provisional ... NOT an approved price"). Approved prices and existing records untouched.

## Done (data applied: supabase/data/catalogue_expanded_apple_samsung_2026-12-06.sql, ..._batch2_...sql)
| Brand | Models | Image source |
|---|---|---|
| Apple | 20 (iPad x5, MacBook x5, Watch x5, AirPods x5; "AirPods Max (USB-C)" corrected to AirPods Max 2) | support.apple.com spec renders; MacBook colours from apple.com store renders |
| Samsung | 16 (Z Fold8 Ultra, Tab x5, Watch x5, Buds x5), image per colour | samsung.com product galleries (latin_en / ae) |
| Sony PlayStation | 5 | direct.playstation.com |
| Microsoft Xbox | Series X, Series X Digital, Series S, One X | xbox.com, Microsoft press image |
| Nintendo | Switch 2, Switch OLED, Switch Lite (5 colours) | qatarmobile.qa |
| Sony audio | WF-1000XM5 (qatarmobile.qa); WH-1000XM6 images uploaded, not yet linked |
| Huawei | Watch Fit 5, Watch Fit 5 Pro (per colour) | qatarmobile.qa |

Categories Tablets / Laptops / Smartwatches / Headphones / Gaming are still INACTIVE (hidden) until the remaining
brands are complete. Galaxy Z Fold8 Ultra is live in Smartphones.

## Corrections
- Xiaomi 18 Fold -> Xiaomi 17T Pro (18 Fold is China-only). Not yet applied.
- AirPods Max (USB-C) -> AirPods Max 2 (applied).

## Pending
Xiaomi, HONOR, OPPO, Huawei (tablets, GT 7/Watch 6), Lenovo, HP, Dell, ASUS, Garmin, Sony (LinkBuds Fit/Open, ULT WEAR),
JBL, Bose; Xbox One S (only a 620px official image found); original Nintendo Switch (no clean official render found).
Temporary storage insert policy `qm_tmp_catalog_import_20261206` (secret path prefix, webp only) must be dropped when done.

## Handover — 2026-12-06 21:30 (Asia/Qatar)

Live on the site (brand > collection > product flow, commit a0509a1):
Apple 45, Samsung 39, Huawei 22 (phones, tablets, laptops, watches, audio), Sony 10 (PlayStation + headphones),
Microsoft/Xbox 4, Nintendo 3, Garmin 5, JBL 5, Bose 5. All with official images (1200x800, 64 px top/bottom margin),
variants, colours (per-colour photos where the maker publishes them) and LOW PILOT prices (not approved prices).

Brand order (best-sellers first): Apple, Samsung, Huawei, Sony, Xiaomi, HONOR, OPPO, Microsoft, Nintendo,
Lenovo, HP, Dell, ASUS, Garmin, Bose, JBL. Collections: phones > tablets > laptops > watches > audio > gaming.
Brand logos: official logos, 1200x800 white frame, same visual weight as Apple/Samsung.

Not yet live (products kept inactive, so the brand stays hidden until ready):
Xiaomi 10 (official global list checked: 18 Pro Max, 18 Pro, 17T Pro, 17T, 17 Ultra; Pad 8 Pro, Pad 8, Pad 7 Pro,
REDMI Pad 2 Pro, REDMI Pad 2 — PRD-00054 "Xiaomi 18 Fold" to be renamed 17T Pro), HONOR 5, OPPO 5, Lenovo 10,
HP 5, Dell 5, ASUS 5, Xbox One S (no hi-res official image), original Nintendo Switch (no clean official render).

Image-quality note: Huawei publishes 800x800 maximum; some Huawei tablet/laptop/earbud images are upscaled 1.3-1.5x.

Cleanup to confirm: temporary storage insert policy qm_tmp_catalog_import_20261206 and helper functions
app.qm_tmp_catalog_row / app.qm_tmp_new_product must be dropped (statement prepared; awaiting confirmation).
