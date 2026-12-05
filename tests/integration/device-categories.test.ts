/**
 * Six collections (2026-12-06): serial numbers for non-cellular devices, the inspection checks that apply
 * to each device type, and condition questions that do not apply to a device type.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HAS_DB } from '../helpers/db.js';
import { createTestApp, idemKey, makeImei, GOOD_ANSWERS, type TestApp } from '../helpers/app.js';
import { actors, approve, ok, tradeIn, type Actors } from '../helpers/flow.js';

const LAPTOP_TECH_ANSWERS: Record<string, boolean> = {
  ACTIVATION_LOCK: true, SCREEN_WORKS: true, SCREEN_CRACK: true, SCREEN_SCRATCH: true, BODY_INTACT: true, BODY_DENT: true,
  BODY_SCRATCH: true, DEVICE_POWERS_ON: true, CAMERA_WORKS: true, BIOMETRIC_WORKS: true, SPEAKER_WORKS: true, MIC_WORKS: true,
  BUTTONS_WORK: true, CHARGING_WORKS: true, WIFI_WORKS: true, BLUETOOTH_WORKS: true,
  KEYBOARD_WORKS: true, TRACKPAD_WORKS: true, PORTS_WORK: true, HINGE_INTACT: true, COOLING_NORMAL: true,
};

describe.skipIf(!HAS_DB)('device categories: serial numbers and per-category checks', () => {
  let t: TestApp; let a: Actors;
  const q = (sql: string, args: unknown[] = []) => t.deps.pool.query(sql, args);
  beforeAll(async () => {
    t = await createTestApp(); a = await actors(t);
    await q(`insert into public.categories (id, name, slug, active, display_order) values
      ('CAT-091', 'Laptops', 'laptops-test', true, 3), ('CAT-092', 'Headphones & Earbuds', 'audio-test', true, 5) on conflict do nothing`);
    await q(`insert into public.products (id, brand_id, category_id, model, device_type, identifier_type, active, display_order) values
      ('PRD-00091', 'BRD-001', 'CAT-091', 'Orbit Book (fictional)', 'LAPTOP', 'SERIAL', true, 91),
      ('PRD-00092', 'BRD-001', 'CAT-092', 'Orbit Buds (fictional)', 'AUDIO', 'SERIAL', true, 92) on conflict do nothing`);
    await q(`insert into public.product_variants (id, product_id, storage, active, display_order) values
      ('VAR-000091', 'PRD-00091', '512GB', true, 1), ('VAR-000092', 'PRD-00092', 'Standard', true, 1) on conflict do nothing`);
    await q(`insert into public.master_prices (id, product_id, variant_id, base_price, effective_from, active, created_by, notes) values
      ('MPR-000091', 'PRD-00091', 'VAR-000091', 1500.00, '2026-01-01T00:00:00+03:00', true, 'test', 'test'),
      ('MPR-000092', 'PRD-00092', 'VAR-000092', 300.00, '2026-01-01T00:00:00+03:00', true, 'test', 'test') on conflict do nothing`);
  });
  afterAll(async () => { await t?.close(); });

  const submitLaptop = (serial: string, answers: Record<string, string> = GOOD_ANSWERS) =>
    t.call('customer.submitTradeIn', a.customer, { vendorId: 'VND-001', branchId: 'BR-0001', variantId: 'VAR-000091', imei: serial, conditionAnswers: answers }, idemKey());

  it('the catalogue tells the client how each device is identified; questions carry their device types', async () => {
    const cat = await ok(t.call('public.catalogTree', a.customer, {}));
    const p = (cat.products as { productId: string; identifierType: string; deviceType: string }[]);
    expect(p.find((x) => x.productId === 'PRD-00091')).toMatchObject({ identifierType: 'SERIAL', deviceType: 'LAPTOP' });
    expect(p.find((x) => x.productId === 'PRD-00001')).toMatchObject({ identifierType: 'IMEI' });
    const qs = await ok(t.call('customer.questions', a.customer, {}));
    const screen = (qs.questions as { key: string; deviceTypes: string[] | null }[]).find((x) => x.key === 'SCREEN')!;
    expect(screen.deviceTypes).toContain('LAPTOP');
    expect(screen.deviceTypes).not.toContain('AUDIO');
  });

  it('a laptop is registered by serial number; phones still need a 15-digit IMEI; duplicates are refused', async () => {
    const sub = await ok(submitLaptop(' c02xk1abcd-9 '));
    const row = await tradeIn(t, String(sub.tradeInId));
    expect(row.identifier_type).toBe('SERIAL');
    expect(row.imei).toBe('C02XK1ABCD-9');
    expect(row.serial_number).toBe('C02XK1ABCD-9');
    expect((await submitLaptop('C02XK1ABCD-9')).status).toBe(422);          // open trade-in for this device
    expect((await submitLaptop('ab')).status).toBe(422);                    // too short
    const phone = await t.call('customer.submitTradeIn', a.customer, { vendorId: 'VND-001', branchId: 'BR-0001', variantId: 'VAR-000001', colorId: 'CLR-000001', imei: 'C02XK1ABCD', conditionAnswers: GOOD_ANSWERS }, idemKey());
    expect(phone.status).toBe(422);
    // The database refuses a malformed serial even if the API were bypassed.
    await expect(q(`update public.trade_ins set imei = 'bad serial!' where id = $1`, [sub.tradeInId])).rejects.toThrow();
  });

  it('the technician checks the serial number and sees the laptop checklist (keyboard, hinge…), not phone-only checks', async () => {
    const sub = await ok(submitLaptop('LPT-778899'));
    const id = String(sub.tradeInId);
    const ws = await ok(t.call('tech.openInspection', a.tech, { tradeInId: id }));
    const codes = (ws.rules as { code: string }[]).map((r) => r.code);
    expect(codes).toEqual(expect.arrayContaining(['KEYBOARD_WORKS', 'TRACKPAD_WORKS', 'HINGE_INTACT', 'SCREEN_CRACK', 'BATTERY_HEALTH']));
    expect(codes).not.toContain('BACK_GLASS');
    expect(codes).not.toContain('BOTH_SIDES_WORK');
    expect((ws.device as { identifierType: string }).identifierType).toBe('SERIAL');
    const wrong = await ok(t.call('tech.checkImei', a.tech, { tradeInId: id, scannedImei: 'LPT-000000' }));
    expect(wrong.match).toBe(false);
    const right = await ok(t.call('tech.checkImei', a.tech, { tradeInId: id, scannedImei: 'lpt-778899' }));
    expect(right.match).toBe(true);
    await ok(t.call('tech.saveInspection', a.tech, { tradeInId: id, answers: LAPTOP_TECH_ANSWERS, batteryHealth: 95 }));
    await ok(t.call('tech.submitOffer', a.tech, { tradeInId: id }, idemKey()));
    await approve(t, id);
    expect((await tradeIn(t, id)).status).toBe('FINAL_OFFER_READY');
    const phoneSub = await ok(t.call('customer.submitTradeIn', a.customer, { vendorId: 'VND-001', branchId: 'BR-0001', variantId: 'VAR-000001', colorId: 'CLR-000001', imei: makeImei(), conditionAnswers: GOOD_ANSWERS }, idemKey()));
    const phone = await ok(t.call('tech.openInspection', a.tech, { tradeInId: String(phoneSub.tradeInId) }));
    const phoneCodes = (phone.rules as { code: string }[]).map((r) => r.code);
    expect(phoneCodes).toContain('BACK_GLASS');
    expect(phoneCodes).not.toContain('KEYBOARD_WORKS');
  });

  it('questions that do not apply to a device type do not move the estimate (earbuds have no screen)', async () => {
    const good = await ok(t.call('customer.estimate', a.customer, { variantId: 'VAR-000092', conditionAnswers: GOOD_ANSWERS }));
    const screenCracked = await ok(t.call('customer.estimate', a.customer, { variantId: 'VAR-000092', conditionAnswers: { ...GOOD_ANSWERS, SCREEN: 'DEAD', CAMERA: 'ISSUE' } }));
    expect(screenCracked.estimate).toBe(good.estimate);
    // Only the questions that apply need answering.
    const partial = { POWER: 'ON', BODY: 'EXCELLENT', CHARGING: 'OK', ACTIVATION_LOCK: 'YES' };
    const p = await ok(t.call('customer.estimate', a.customer, { variantId: 'VAR-000092', conditionAnswers: partial }));
    expect(p.estimate).toBe(good.estimate);
    // For a phone the screen still counts.
    const ph = await ok(t.call('customer.estimate', a.customer, { variantId: 'VAR-000001', conditionAnswers: GOOD_ANSWERS }));
    const phCracked = await ok(t.call('customer.estimate', a.customer, { variantId: 'VAR-000001', conditionAnswers: { ...GOOD_ANSWERS, SCREEN: 'CRACKED' } }));
    expect(Number(phCracked.estimate)).toBeLessThan(Number(ph.estimate));
    // Account still signed in blocks earbuds too.
    const blocked = await t.call('customer.estimate', a.customer, { variantId: 'VAR-000092', conditionAnswers: { ...partial, ACTIVATION_LOCK: 'NO' } });
    expect(blocked.status).toBe(422);
  });

  it('every check of every device type sits in a group the technician screen shows', async () => {
    const r = await q(`select code, group_name from public.inspection_rules where active`);
    for (const row of r.rows) expect(['Identity', 'Display', 'Body', 'Functions', 'Battery']).toContain(row.group_name);
    const sub = await ok(t.call('customer.submitTradeIn', a.customer, { vendorId: 'VND-001', branchId: 'BR-0001', variantId: 'VAR-000092', imei: 'BUDS-12345', conditionAnswers: GOOD_ANSWERS }, idemKey()));
    const ws = await ok(t.call('tech.openInspection', a.tech, { tradeInId: String(sub.tradeInId) }));
    const codes = (ws.rules as { code: string }[]).map((x) => x.code);
    expect(codes).toEqual(expect.arrayContaining(['BOTH_SIDES_WORK', 'CASE_WORKS', 'ACCOUNT_REMOVED']));
    expect(codes).not.toContain('SCREEN_CRACK');
  });
});
