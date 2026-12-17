/**
 * public.estimate (owner request 2026-12-16): the website walks a visitor through the whole trade-in and asks
 * them to sign in or register only when they submit. The estimate before sign-in is the same figure the
 * customer gets after it, it needs no token, writes nothing, and submitting still needs an account.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HAS_DB } from '../helpers/db.js';
import { createTestApp, idemKey, GOOD_ANSWERS, type TestApp } from '../helpers/app.js';
import { actors, ok, type Actors } from '../helpers/flow.js';

describe.skipIf(!HAS_DB)('public estimate for the website', () => {
  let t: TestApp; let a: Actors;
  beforeAll(async () => { t = await createTestApp(); a = await actors(t); });
  afterAll(async () => { await t?.close(); });

  it('gives a visitor with no token the same figure as a signed-in customer, and stores nothing', async () => {
    const audits = async () => Number((await t.deps.pool.query(`select count(*)::int as n from public.audit_logs`)).rows[0].n);
    const before = await audits();
    const guest = await ok(t.call('public.estimate', null, { variantId: 'VAR-000001', conditionAnswers: GOOD_ANSWERS }));
    expect(await audits()).toBe(before);
    const cust = await ok(t.call('customer.estimate', a.customer, { variantId: 'VAR-000001', conditionAnswers: GOOD_ANSWERS }));
    expect(guest.estimate).toBe(cust.estimate);
    expect(guest.estimatedGrade).toBe(cust.estimatedGrade);
    expect(guest).not.toHaveProperty('basePrice');
  });

  it('refuses bad input and still answers in plain words', async () => {
    const r = await t.call('public.estimate', null, { variantId: 'VAR-999999', conditionAnswers: GOOD_ANSWERS });
    expect(r.status).toBe(422);
    const bad = await t.call('public.estimate', null, { variantId: 42 });
    expect(bad.status).toBe(422);
  });

  it('submitting still needs an account', async () => {
    const r = await t.call('customer.submitTradeIn', null, { vendorId: 'VND-001', branchId: 'BR-0001', variantId: 'VAR-000001', imei: '490154203237518', conditionAnswers: GOOD_ANSWERS }, idemKey());
    expect([401, 403]).toContain(r.status);
  });
});
