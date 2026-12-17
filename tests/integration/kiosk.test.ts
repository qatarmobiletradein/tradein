/**
 * Kiosk Management System, phase 1 (owner approval 2026-12-17): kiosk agents at a partner's store.
 * A platform admin places the agent at one store branch; the agent finds or registers the customer and enters the
 * trade-in through the same create path as the website (channel KIOSK), always at their own kiosk.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HAS_DB } from '../helpers/db.js';
import { createTestApp, idemKey, makeImei, GOOD_ANSWERS, type TestApp } from '../helpers/app.js';
import { actors, ok, submit, type Actors } from '../helpers/flow.js';

describe.skipIf(!HAS_DB)('kiosk agents', () => {
  let t: TestApp; let a: Actors; let agent = ''; let agentId = '';
  beforeAll(async () => { t = await createTestApp(); a = await actors(t); });
  afterAll(async () => { await t?.close(); });

  it('only a platform admin places a kiosk agent, and only with a store and a branch', async () => {
    const base = { mode: 'CREATE', phone: '55000511', fullName: 'Kiosk Agent One', role: 'KIOSK_AGENT', username: 'kiosk.one' };
    expect((await t.call('admin.updateStaff', a.sa, { ...base, vendorId: 'VND-001' }, idemKey())).body.message).toMatch(/store and the branch/);
    const byPartner = await t.call('vendor.saveStaff', a.partnerAdmin, { ...base, vendorId: 'VND-001', branchId: 'BR-0001' }, idemKey());
    expect(byPartner.status).toBe(403);
    const made = await ok(t.call('admin.updateStaff', a.sa, { ...base, vendorId: 'VND-001', branchId: 'BR-0001' }, idemKey()));
    agentId = String(made.userId);
    const row = (await t.deps.pool.query('select role, vendor_id, branch_id from public.app_users where id = $1', [agentId])).rows[0];
    expect(row).toEqual({ role: 'KIOSK_AGENT', vendor_id: 'VND-001', branch_id: 'BR-0001' });
    // The partner's own managers neither see nor manage the agent.
    const list = await ok(t.call('vendor.staff', a.partnerAdmin, {}));
    expect((list.staff as { userId: string }[]).some((u) => u.userId === agentId)).toBe(false);
    const edit = await t.call('vendor.saveStaff', a.partnerAdmin, { userId: agentId, fullName: 'Renamed' }, idemKey());
    expect([403, 404]).toContain(edit.status);
    agent = await t.tokenFor(agentId);
  });

  it('a kiosk agent lands in the kiosk workspace, placed at their kiosk', async () => {
    const me = await ok(t.call('me.context', agent));
    expect(me.portal).toBe('kiosk');
    const k = await ok(t.call('kiosk.context', agent));
    expect(k).toMatchObject({ vendorId: 'VND-001', branchId: 'BR-0001' });
    expect(String(k.branchName)).not.toBe('');
  });

  it('finds or registers the customer by mobile number', async () => {
    const none = await ok(t.call('kiosk.findCustomer', agent, { phone: '5500 0777' }));
    expect(none.found).toBe(false);
    const reg = await ok(t.call('kiosk.registerCustomer', agent, { fullName: 'Walk In Customer', phone: '55000777' }, idemKey()));
    const cid = (reg.customer as { customerId: string }).customerId;
    const row = (await t.deps.pool.query('select auth_user_id, status from public.customers where id = $1', [cid])).rows[0];
    expect(row).toEqual({ auth_user_id: null, status: 'ACTIVE' });
    const found = await ok(t.call('kiosk.findCustomer', agent, { phone: '+974 5500 0777' }));
    expect((found.customer as { customerId: string }).customerId).toBe(cid);
    expect((await t.call('kiosk.registerCustomer', agent, { fullName: 'Again', phone: '55000777' }, idemKey())).body.message).toMatch(/already has an account/);
    // A staff number is never a customer.
    expect((await t.call('kiosk.findCustomer', agent, { phone: '55000511' })).body.message).toMatch(/staff account/);
  });

  it('enters the trade-in through the website\'s create path, at the agent\'s own kiosk, channel KIOSK', async () => {
    const cid = (await ok(t.call('kiosk.findCustomer', agent, { phone: '55000777' })).then((r) => r.customer as { customerId: string })).customerId;
    const imei = makeImei();
    // The screen asks for another branch: the server places it at the kiosk anyway.
    const res = await ok(t.call('kiosk.submitTradeIn', agent, {
      customerId: cid, vendorId: 'VND-001', branchId: 'BR-0002', variantId: 'VAR-000001', imei, conditionAnswers: GOOD_ANSWERS,
    }, idemKey()));
    const row = (await t.deps.pool.query('select customer_id, vendor_id, branch_id, channel, created_by_staff, status from public.trade_ins where id = $1', [res.tradeInId])).rows[0];
    expect(row).toEqual({ customer_id: cid, vendor_id: 'VND-001', branch_id: 'BR-0001', channel: 'KIOSK', created_by_staff: agentId, status: 'PENDING_TECHNICIAN' });
    // Same estimate as the website for the same device and answers.
    const est = await ok(t.call('public.estimate', null, { variantId: 'VAR-000001', vendorId: 'VND-001', conditionAnswers: GOOD_ANSWERS }));
    expect(res.estimate).toBe(est.estimate);
    // One open trade-in per device, whichever channel.
    const again = await t.call('kiosk.submitTradeIn', agent, { customerId: cid, variantId: 'VAR-000001', imei, conditionAnswers: GOOD_ANSWERS }, idemKey());
    expect(again.body.message).toMatch(/already an open trade-in/);
    const list = await ok(t.call('kiosk.tradeIns', agent));
    expect((list.tradeIns as { tradeInId: string }[]).map((x) => x.tradeInId)).toContain(res.tradeInId);
  });

  it('keeps online trade-ins ONLINE and keeps each side out of the other\'s actions', async () => {
    const online = await submit(t, a.customer);
    const row = (await t.deps.pool.query('select channel, created_by_staff from public.trade_ins where id = $1', [online.tradeInId])).rows[0];
    expect(row).toEqual({ channel: 'ONLINE', created_by_staff: null });
    expect((await t.call('kiosk.context', a.customer)).status).toBe(403);
    expect((await t.call('kiosk.findCustomer', a.partnerAdmin, { phone: '55000777' })).status).toBe(403);
    expect((await t.call('customer.submitTradeIn', agent, { vendorId: 'VND-001', branchId: 'BR-0001', variantId: 'VAR-000001', imei: makeImei(), conditionAnswers: GOOD_ANSWERS }, idemKey())).status).toBe(403);
    expect((await t.call('admin.staff', agent, {})).status).toBe(403);
  });

  it('a deactivated kiosk branch stops the agent at once', async () => {
    await t.deps.pool.query(`update public.branches set active = false where id = 'BR-0001'`);
    expect((await t.call('kiosk.context', agent)).status).toBeGreaterThanOrEqual(401);
    await t.deps.pool.query(`update public.branches set active = true where id = 'BR-0001'`);
  });
});
