-- Applied 2026-12-07 on staging (record). Temporary helpers app.qm_tmp_catalog_row / app.qm_tmp_new_product
-- (same bodies as 2026-12-06) and temporary storage insert policy qm_tmp_catalog_import_20261207 were used.
-- CLEANUP STILL TO CONFIRM (Supabase asks for approval):
--   drop policy if exists qm_tmp_catalog_import_20261207 on storage.objects;
--   drop function if exists app.qm_tmp_catalog_row(text,text,text,int,text,text,text);
--   drop function if exists app.qm_tmp_new_product(text,text,text,text,text,int,int);

-- Order: devices first. Collections phones > tablets > laptops > gaming > watches > audio (so Sony shows
-- PlayStation before headphones). Brands: Apple, Samsung, Huawei, Sony, Xiaomi, HONOR, OPPO, Microsoft,
-- Nintendo, Lenovo, HP, Dell, ASUS, Garmin, Bose, JBL.
update categories c set display_order=v.o from (values ('CAT-001',1),('CAT-003',2),('CAT-004',3),('CAT-007',4),('CAT-005',5),('CAT-006',6)) v(id,o) where c.id=v.id;
update products p set display_order=c.display_order*1000+(p.display_order % 1000) from categories c where c.id=p.category_id;

-- Xiaomi (images: mi.com global store, 1600 px): 18 Pro Max, 18 Pro, 17 Ultra, 17T Pro (was "18 Fold", China-only),
-- 17T, REDMI Note 17 Pro Max 5G (new PRD-00188); Pad 8 Pro, Pad 8, Pad 7 Pro, REDMI Pad 2 Pro, REDMI Pad 2;
-- new: Watch S5 46mm (00189), Watch 5 (00190), Buds 6 (00191), REDMI Buds 8 Pro (00192).
-- OPPO (images: qatarmobile.qa 1200 px, models sold in Qatar): 00062 Reno 14 Pro 5G, 00063 Reno 14 F 5G,
-- 00064 A5 Pro 5G, 00065 A5 5G, 00066 A60 5G (pilot prices lowered to 40/25/15/10/8).
-- HONOR (qatarmobile.qa): 00057 Magic V3 (40), 00058 X9d 5G (15). 00059-00061 stay hidden.
-- ASUS: new 00193 ROG Xbox Ally X (gaming, 45). Lenovo: 00086 Idea Tab 11 5G (tablet).

-- 2026-12-07 08:40: owner "don't hide anything": every remaining inactive product activated with default variants
-- (laptop 512GB|1TB, tablet 128GB|256GB, phone 256GB|512GB, others Standard) and its pilot price from the file.
-- Xbox One S uses xbox-one-s-v2 (official 620 px source, upscaled). 191 products live, 0 hidden.
-- Still without an official image (icon shown): HONOR Magic8 Pro, 600 Pro, 600; Nintendo Switch (original);
-- Lenovo 4 tablets + 5 laptops; HP 5; Dell 5; ASUS 5 laptops. Model names for these come from the owner's file
-- and are not yet verified against the makers' sites.
