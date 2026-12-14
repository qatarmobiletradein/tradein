/**
 * Carrefour pays the customer in its own systems (owner decision 2026-12-09): in Qatar Mobile's system a
 * Carrefour employee only confirms that the value was sent, and the customer is told — in the app and by
 * SMS — who paid, in what form, and asked to confirm. No Qatar Mobile voucher number reaches the customer.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HAS_DB } from '../helpers/db.js';
import { createTestApp, idemKey, makeImei, GOOD_ANSWERS, type TestApp } from '../helpers/app.js';
import { actors, inspectAndOffer, ok, type Actors } from '../helpers/flow.js';

const settle = () => new Promise((r) => setTimeout(r, 50)); // after-commit tasks run without delaying the response

describe.skipIf(!HAS_DB)('partner-paid payout: customer notice and SMS', () => {
  let t: TestApp; let a: Actors; let crfStaff = '';
  beforeAll(async () => {
    t = await createTestApp({ CUSTOMER_PORTAL_URL: 'https://qmtradein.com' });
    a = await actors(t);
    const q = (sql: string, args: unknown[] = []) => t.deps.pool.query(sql, args);
    await q(`insert into public.vendors (id, name, code, default_commission_rate, status) values ('VND-009', 'Carrefour', 'CAR', 0.05, 'ACTIVE') on conflict do nothing`);
    await q(`insert into public.branches (id, vendor_id, name, active) values ('BR-0099', 'VND-009', 'City Center', true) on conflict do nothing`);
    await q(`insert into public.app_users (id, full_name, phone, role, vendor_id, branch_id, status) values ('USR-00082', 'Carrefour Staff', '+97430000082', 'VENDOR_STAFF', 'VND-009', 'BR-0099', 'ACTIVE') on conflict do nothing`);
    crfStaff = await t.tokenFor('USR-00082');
    for (const method of ['CARREFOUR_CLUB_CREDIT', 'EXTERNAL_VOUCHER']) await ok(t.call('admin.savePayoutMethod', a.sa, { vendorId: 'VND-009', method, enabled: true }, idemKey()));
  });
  afterAll(async () => { await t?.close(); });

  async function handedOver(method: string) {
    const imei = makeImei();
    const sub = await ok(t.call('customer.submitTradeIn', a.customer, { vendorId: 'VND-009', branchId: 'BR-0099', variantId: 'VAR-000001', colorId: 'CLR-000001', imei, conditionAnswers: GOOD_ANSWERS }, idemKey()));
    const id = String(sub.tradeInId);
    await inspectAndOffer(t, a.tech, id, imei);
    await ok(t.call('customer.acceptOffer', a.customer, { tradeInId: id, payoutMethod: method }, idemKey()));
    await ok(t.call('tech.receiveDevice', a.tech, { tradeInId: id }, idemKey()));
    return id;
  }
  const phoneOf = async (id: string) => String((await t.deps.pool.query('select customer_phone from public.trade_ins where id = $1', [id])).rows[0].customer_phone);

  it('Carrefour MY CLUB credit: the notification says Carrefour paid, carries no internal number, and one SMS goes out after commit', async () => {
    const id = await handedOver('CARREFOUR_CLUB_CREDIT');
    const before = t.sms.texts.length;
    await ok(t.call('vendor.issuePayout', crfStaff, { tradeInId: id, externalReference: 'CLUB-779004' }, idemKey()));
    await settle();

    const n = (await t.deps.pool.query(`select title, message, action_payload from public.notifications where action_type = 'PAYOUT_ACK' and entity_id = $1`, [id])).rows[0];
    const voucherNo = String((await t.deps.pool.query('select voucher_number from public.vouchers where trade_in_id = $1', [id])).rows[0].voucher_number);
    expect(n.title).toMatch(/^Carrefour added .+ to your Carrefour MY CLUB account$/);
    expect(n.message).toContain('CLUB-779004');
    expect(n.message).not.toContain(voucherNo);
    expect(n.action_payload).toMatchObject({ partnerPaid: true });
    expect(String(n.action_payload.titleAr)).toContain('كارفور ماي كلوب');
    expect(String(n.action_payload.note)).toContain('contact Carrefour');

    const sent = t.sms.texts.slice(before);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(await phoneOf(id));
    expect(sent[0]!.text).toContain('Carrefour added');
    expect(sent[0]!.text).toContain('qmtradein.com');
    expect(sent[0]!.text).not.toContain(voucherNo);

    // The customer's own view: Carrefour's payout, not a Qatar Mobile voucher.
    const view = (await ok(t.call('customer.tradeIn', a.customer, { tradeInId: id }))).tradeIn as Record<string, unknown>;
    expect(view.voucherNumber).toBeUndefined();
    expect(view.partnerPayout).toMatchObject({ method: 'CARREFOUR_CLUB_CREDIT', paidBy: 'Carrefour', reference: 'CLUB-779004' });
    expect(String(view.statusDetail)).toContain('Carrefour added the value');
  });

  it('Carrefour voucher: its own words; a replayed request sends no second SMS', async () => {
    const id = await handedOver('EXTERNAL_VOUCHER');
    const before = t.sms.texts.length;
    const key = idemKey();
    await ok(t.call('vendor.issuePayout', crfStaff, { tradeInId: id, externalReference: 'EV-55120' }, key));
    await ok(t.call('vendor.issuePayout', crfStaff, { tradeInId: id, externalReference: 'EV-55120' }, key)); // replay
    await settle();
    const sent = t.sms.texts.slice(before);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain('Carrefour issued you a voucher');
  });

  it('a failed confirmation sends nothing', async () => {
    const id = await handedOver('CARREFOUR_CLUB_CREDIT');
    const before = t.sms.texts.length;
    const r = await t.call('vendor.issuePayout', a.customer, { tradeInId: id, externalReference: 'CLUB-1' }, idemKey()); // a customer cannot
    expect(r.status).toBeGreaterThanOrEqual(400);
    await settle();
    expect(t.sms.texts.length).toBe(before);
  });
});

describe.skipIf(!HAS_DB)('partner-paid payout: no SMS to test numbers', () => {
  let t: TestApp;
  afterAll(async () => { await t?.close(); });
  it('with OTP_TEST_NUMBERS="*" (codes shown on screen) no customer SMS is sent', async () => {
    t = await createTestApp({ OTP_TEST_NUMBERS: '*' });
    const a = await actors(t);
    const imei = makeImei();
    const sub = await ok(t.call('customer.submitTradeIn', a.customer, { vendorId: 'VND-001', branchId: 'BR-0001', variantId: 'VAR-000001', colorId: 'CLR-000001', imei, conditionAnswers: GOOD_ANSWERS }, idemKey()));
    const id = String(sub.tradeInId);
    await inspectAndOffer(t, a.tech, id, imei);
    await ok(t.call('admin.savePayoutMethod', a.sa, { vendorId: 'VND-001', method: 'CASH', enabled: true }, idemKey()));
    await ok(t.call('customer.acceptOffer', a.customer, { tradeInId: id, payoutMethod: 'CASH' }, idemKey()));
    await ok(t.call('tech.receiveDevice', a.tech, { tradeInId: id }, idemKey()));
    await ok(t.call('vendor.issuePayout', a.mgrMall, { tradeInId: id, cashHandedOver: true }, idemKey()));
    await settle();
    expect(t.sms.texts).toHaveLength(0);
  });
});
