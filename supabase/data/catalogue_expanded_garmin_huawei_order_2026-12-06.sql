-- Applied 2026-12-06 (record of what was run against staging Supabase ytniownkhjolgfplegsv).
-- Helpers app.qm_tmp_catalog_row / app.qm_tmp_new_product are temporary and dropped at the end of the import.

-- Brand logos (official SVG logos from Wikimedia Commons, rendered at 3840 px, 1200x800 white frame,
-- wordmarks fill the width like Samsung, square marks fill the height like Apple) + all brands active.
update brands set logo_url='https://ytniownkhjolgfplegsv.supabase.co/storage/v1/object/public/catalog-media/products/expanded-d23423cad31a48c0a79054ed031b8a2e/brand-logo-'||lower(id)||'.webp', active=true where id between 'BRD-004' and 'BRD-017';
update categories set active=true where id in ('CAT-003','CAT-004','CAT-005','CAT-006','CAT-007');

-- Ordering (owner 2026-12-06): Apple, Samsung, Huawei, other device makers, consoles, then watch/audio brands;
-- collections phones > tablets > laptops > watches > audio > gaming; products follow their collection.
update brands b set display_order=v.o from (values ('BRD-002',1),('BRD-003',2),('BRD-007',3),('BRD-004',4),('BRD-005',5),('BRD-006',6),('BRD-008',7),('BRD-009',8),('BRD-010',9),('BRD-011',10),('BRD-013',11),('BRD-016',12),('BRD-017',13),('BRD-012',14),('BRD-014',15),('BRD-015',16)) v(id,o) where b.id=v.id;
update categories c set display_order=v.o from (values ('CAT-001',1),('CAT-003',2),('CAT-004',3),('CAT-005',4),('CAT-006',5),('CAT-007',6)) v(id,o) where c.id=v.id;
update products p set display_order=c.display_order*1000+(p.display_order % 1000) from categories c where c.id=p.category_id;

-- Garmin (images: res.garmin.com cf-xl.png 1200px)
select app.qm_tmp_catalog_row(pid,model,img,yr,vars,cols,cimgs) from (values
('00132',null,'garmin-fenix-9-pro--titanium',2026,'43mm|47mm|51mm','Titanium|Carbon Gray DLC Titanium|Autumn Gold Titanium','garmin-fenix-9-pro--titanium|garmin-fenix-9-pro--carbon-gray-dlc-titanium|garmin-fenix-9-pro--autumn-gold-titanium'),
('00133',null,'garmin-fenix-9--titanium',2026,'43mm|47mm|51mm','Titanium|Carbon Gray DLC Titanium','garmin-fenix-9--titanium|garmin-fenix-9--carbon-gray-dlc-titanium'),
('00134',null,'garmin-forerunner-970--carbon-gray-dlc-titanium',2025,'47mm','Carbon Gray DLC Titanium|Soft Gold Titanium|Titanium','garmin-forerunner-970--carbon-gray-dlc-titanium|garmin-forerunner-970--soft-gold-titanium|garmin-forerunner-970--titanium'),
('00135',null,'garmin-venu-4--slate',2025,'41mm|45mm','Slate|Silver|Lunar Gold','garmin-venu-4--slate|garmin-venu-4--silver|garmin-venu-4--lunar-gold'),
('00136',null,'garmin-forerunner-570--slate-gray',2025,'42mm|47mm','Slate Gray|Indigo|Amp Yellow|Raspberry|Cloud Blue','garmin-forerunner-570--slate-gray|garmin-forerunner-570--indigo|garmin-forerunner-570--amp-yellow|garmin-forerunner-570--raspberry|garmin-forerunner-570--cloud-blue')
) t(pid,model,img,yr,vars,cols,cimgs);

-- Huawei full range (owner 2026-12-06). New products PRD-00176..00187 created with app.qm_tmp_new_product
-- (low pilot prices: phones 30-70, laptops 30-60, audio 5-15 QAR). Images: Huawei UAE/KSA store SKU photos (800x800).
-- 00176 Pura 90s Pro Max 60 | 00177 Pura 90s Pro 50 | 00178 Mate X7 70 | 00179 Mate 80 Pro 55 | 00180 nova 16s Pro 30
-- 00181 MateBook X Pro 60 | 00182 MateBook 14 40 | 00183 MateBook D 16 30
-- 00184 FreeBuds Pro 5 15 | 00185 FreeClip 2 15 | 00186 FreeBuds 6 10 | 00187 FreeBuds SE 4 ANC 5
-- Renames: 00077 MatePad Pro 12.2 (2025), 00078 MatePad Pro Max, 00080 MatePad 12 X (2025), 00081 MatePad 11.5 S (2026).
