-- =====================================================================
-- 20261206000100_device_categories.sql
--
-- Six collections (smartphones, tablets, laptops, smartwatches, headphones & earbuds, gaming consoles).
--
--   products.identifier_type   IMEI (cellular phones), SERIAL (laptops, audio, consoles), IMEI_OR_SERIAL
--                              (tablets and watches: cellular models have an IMEI, Wi-Fi models a serial)
--   trade_ins.identifier_type  what the customer actually gave: IMEI (15 digits, Luhn) or SERIAL
--                              (4-30 upper-case letters, digits, dashes). The value stays in trade_ins.imei so
--                              every existing rule (open-device uniqueness, search, masking) keeps working.
--   inspection_rules.device_types  which device types a check applies to (null = every type). Existing
--                              phone checks keep applying to phones exactly as before; new checks cover the
--                              other categories. A check that does not apply is not asked and not scored.
--
-- Additive. Every existing trade-in is IMEI, every existing product is IMEI unless it is a non-phone.
-- =====================================================================

alter table public.products add column if not exists identifier_type text not null default 'IMEI';
alter table public.products drop constraint if exists products_identifier_type_check;
alter table public.products add constraint products_identifier_type_check check (identifier_type in ('IMEI','SERIAL','IMEI_OR_SERIAL'));
update public.products set identifier_type = case device_type
    when 'TABLET' then 'IMEI_OR_SERIAL' when 'WATCH' then 'IMEI_OR_SERIAL'
    when 'LAPTOP' then 'SERIAL' when 'AUDIO' then 'SERIAL' when 'OTHER' then 'SERIAL' else 'IMEI' end
  where identifier_type = 'IMEI' and device_type is not null and device_type <> 'SMARTPHONE';

alter table public.trade_ins add column if not exists identifier_type text not null default 'IMEI';
alter table public.trade_ins drop constraint if exists trade_ins_identifier_type_check;
alter table public.trade_ins add constraint trade_ins_identifier_type_check check (identifier_type in ('IMEI','SERIAL'));
alter table public.trade_ins drop constraint if exists trade_ins_imei_check;
alter table public.trade_ins add constraint trade_ins_imei_check check (
  imei is null or imei ~ '^[0-9]{15}$' or (identifier_type = 'SERIAL' and imei ~ '^[A-Z0-9][A-Z0-9-]{3,29}$'));

alter table public.inspections drop constraint if exists inspections_scanned_imei_check;
alter table public.inspections add constraint inspections_scanned_imei_check check (
  scanned_imei is null or scanned_imei ~ '^[0-9]{15}$' or scanned_imei ~ '^[A-Z0-9][A-Z0-9-]{3,29}$');

alter table public.inspection_rules add column if not exists device_types text[];
alter table public.inspection_rules drop constraint if exists inspection_rules_device_types_check;
alter table public.inspection_rules add constraint inspection_rules_device_types_check check (
  device_types is null or device_types <@ array['SMARTPHONE','TABLET','WATCH','LAPTOP','AUDIO','OTHER']::text[]);

-- Existing checks: where each one makes sense (phones keep every check they had).
update public.inspection_rules set device_types = v.types::text[] from (values
  ('ACTIVATION_LOCK',  '{SMARTPHONE,TABLET,WATCH,LAPTOP}'),
  ('SCREEN_WORKS',     '{SMARTPHONE,TABLET,WATCH,LAPTOP}'),
  ('SCREEN_CRACK',     '{SMARTPHONE,TABLET,WATCH,LAPTOP}'),
  ('SCREEN_SCRATCH',   '{SMARTPHONE,TABLET,WATCH,LAPTOP}'),
  ('BACK_GLASS',       '{SMARTPHONE,TABLET}'),
  ('CAMERA_WORKS',     '{SMARTPHONE,TABLET,LAPTOP}'),
  ('BIOMETRIC_WORKS',  '{SMARTPHONE,TABLET,LAPTOP}'),
  ('SPEAKER_WORKS',    '{SMARTPHONE,TABLET,WATCH,LAPTOP,AUDIO}'),
  ('MIC_WORKS',        '{SMARTPHONE,TABLET,WATCH,LAPTOP,AUDIO}'),
  ('CHARGING_WORKS',   '{SMARTPHONE,TABLET,WATCH,LAPTOP,AUDIO}'),
  ('WIFI_WORKS',       '{SMARTPHONE,TABLET,WATCH,LAPTOP,OTHER}'),
  ('BATTERY_HEALTH',   '{SMARTPHONE,TABLET,WATCH,LAPTOP}')
) as v(code, types) where inspection_rules.code = v.code and inspection_rules.device_types is null;

-- New checks for the other categories (ids continue the IRL counter).
insert into public.inspection_rules (id, code, group_name, question, input_type, good_label, bad_label, score_impact, is_blocking, display_order, active, device_types, notes)
values
  ('IRL-019','KEYBOARD_WORKS','Functions','Keyboard (every key)','SWITCH','Works','Faulty',10,false,40,true,'{LAPTOP}','2026-12-06 laptops'),
  ('IRL-020','TRACKPAD_WORKS','Functions','Trackpad / touchpad','SWITCH','Works','Faulty',8,false,41,true,'{LAPTOP}','2026-12-06 laptops'),
  ('IRL-021','PORTS_WORK','Functions','Ports (USB-C / USB / HDMI)','SWITCH','Work','Faulty',5,false,42,true,'{LAPTOP,OTHER}','2026-12-06 laptops and consoles'),
  ('IRL-022','HINGE_INTACT','Body','Hinge','SWITCH','Firm','Loose or broken',8,false,43,true,'{LAPTOP}','2026-12-06 laptops'),
  ('IRL-023','SENSORS_WORK','Functions','Heart-rate and health sensors','SWITCH','Work','Faulty',8,false,44,true,'{WATCH}','2026-12-06 smartwatches'),
  ('IRL-024','STRAP_INCLUDED','Functions','Strap / band','SWITCH','Included','Missing',3,false,45,true,'{WATCH}','2026-12-06 smartwatches'),
  ('IRL-025','BOTH_SIDES_WORK','Functions','Both earbuds / both ear cups play','SWITCH','Both work','One side faulty',30,false,46,true,'{AUDIO}','2026-12-06 audio'),
  ('IRL-026','CASE_WORKS','Functions','Charging case','SWITCH','Included and charges','Missing or faulty',15,false,47,true,'{AUDIO}','2026-12-06 audio (headphones without a case: mark as included)'),
  ('IRL-027','ANC_WORKS','Functions','Noise cancellation','SWITCH','Works / not a feature','Faulty',6,false,48,true,'{AUDIO}','2026-12-06 audio'),
  ('IRL-028','VIDEO_OUTPUT','Functions','Video output to a display','SWITCH','Picture shown','No picture',30,false,49,true,'{OTHER}','2026-12-06 gaming consoles'),
  ('IRL-029','CONTROLLER_WORKS','Functions','Controller(s) included and working','SWITCH','Included and works','Missing or faulty',12,false,50,true,'{OTHER}','2026-12-06 gaming consoles'),
  ('IRL-030','DISC_DRIVE_WORKS','Functions','Disc drive (digital editions: not a feature)','SWITCH','Works / not a feature','Faulty',8,false,51,true,'{OTHER}','2026-12-06 gaming consoles'),
  ('IRL-031','COOLING_NORMAL','Functions','Fan and temperature','SWITCH','Normal','Loud or overheating',6,false,52,true,'{OTHER,LAPTOP}','2026-12-06 consoles and laptops'),
  ('IRL-032','ACCOUNT_REMOVED','Identity','Owner account signed out / console reset','LOCK','Removed','Still signed in',0,true,2,true,'{OTHER,AUDIO}','2026-12-06 consoles and audio (Find My / account)')
on conflict (code) do nothing;
update public.id_counters set last_value = greatest(last_value, 32) where scope = 'IRL';
