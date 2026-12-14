/**
 * Customer words name the partner and the branch the customer chose — never "the shop"
 * (owner request 2026-12-09): "Our inspection team will contact you. You can bring your device to
 * Demo Electronics (fictional) – Demo Mall Branch (fictional)."
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HAS_DB } from '../helpers/db.js';
import { createTestApp, idemKey, makeImei, GOOD_ANSWERS, type TestApp } from '../helpers/app.js';
import { actors, ok, type Actors } from '../helpers/flow.js';

describe.skipIf(!HAS_DB)('customer messages name the partner and branch', () => {
  let t: TestApp; let a: Actors; let place = '';
  beforeAll(async () => {
    t = await createTestApp(); a = await actors(t);
    const r = await t.deps.pool.query(`select v.name as v, b.name as b from public.vendors v join public.branches b on b.vendor_id = v.id where b.id = 'BR-0001'`);
    place = `${r.rows[0].v} – ${r.rows[0].b}`;
  });
  afterAll(async () => { await t?.close(); });

  it('after submitting: the inspection-team sentence with the chosen partner and branch', async () => {
    const sub = await ok(t.call('customer.submitTradeIn', a.customer, { vendorId: 'VND-001', branchId: 'BR-0001', variantId: 'VAR-000001', colorId: 'CLR-000001', imei: makeImei(), conditionAnswers: GOOD_ANSWERS }, idemKey()));
    expect(sub.message).toBe(`Our inspection team will contact you. You can bring your device to ${place}. The final value is confirmed after inspection.`);
    const view = (await ok(t.call('customer.tradeIn', a.customer, { tradeInId: sub.tradeInId }))).tradeIn as Record<string, string>;
    expect(view.statusDetail).toBe(`Our inspection team will contact you. You can bring your device to ${place}.`);
    expect(view.statusDetail).not.toMatch(/\bshop\b/i);
  });

  it('no customer status text mentions a voucher or leaves "the shop" once placed', async () => {
    const { CUSTOMER_STATUS_TEXT } = await import('../../packages/domain/src/constants.js');
    const { atPlace } = await import('../../apps/api/src/services/views.js');
    for (const [status, v] of Object.entries(CUSTOMER_STATUS_TEXT)) {
      expect(atPlace(v.detail, place), status).not.toMatch(/\bshop\b/i);
      expect(v.detail, status).not.toMatch(/\bvoucher\b/i);
      expect(v.label, status).not.toMatch(/\bvoucher\b/i);
    }
  });
});
