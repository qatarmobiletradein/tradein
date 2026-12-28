/**
 * Kiosk Management System, phase 1 (owner approval 2026-12-17): kiosk agents at a partner's store.
 * A platform admin places the agent at one store branch; the agent finds or registers the customer and enters the
 * trade-in through the same create path as the website (channel KIOSK), always at their own kiosk.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HAS_DB } from '../helpers/db.js';
import { createTestApp, idemKey, makeImei, GOOD_ANSWERS, type TestApp } from '../helpers/app.js';
import { actors, ok, submit, ALL_GOOD_TECH_ANSWERS, type Actors } from '../helpers/flow.js';

const ID = { idDocument: '28763400123', dataConsent: true };
const PNG = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]).toString('base64')}`;

/** The staff member inspects at the counter with the technician's screen and rules (owner decision 2026-12-18). */
async function inspectAtCounter(t: TestApp, who: string, tradeInId: string, imei: string, photos = 2, answers = ALL_GOOD_TECH_ANSWERS) {
  await ok(t.call('tech.openInspection', who, { tradeInId }));
  expect((await ok(t.call('tech.checkImei', who, { tradeInId, scannedImei: imei }))).match).toBe(true);
  await ok(t.call('tech.saveInspection', who, { tradeInId, answers, batteryHealth: 95 }));
  if (photos) await ok(t.call('tech.uploadPhotos', who, { tradeInId, photos: Array.from({ length: photos }, (_, i) => ({ category: i ? 'BACK' : 'FRONT', dataUrl: PNG })) }));
}

describe.skipIf(!HAS_DB)('kiosk agents', () => {
  let t: TestApp; let a: Actors; let agent = ''; let agentId = '';
  beforeAll(async () => { t = await createTestApp(); a = await actors(t); });
  afterAll(async () => { await t?.close(); });

  it('only a platform admin places a kiosk agent, and only with a store and a branch', async () => {
    const base = { mode: 'CREATE', phone: '55000511', fullName: 'Kiosk Agent One', role: 'KIOSK_AGENT', username: 'kiosk.one' };
    expect((await t.call('admin.updateStaff', a.sa, { ...base, vendorId: 'VND-001' }, idemKey())).body.message).toMatch(/Choose the branch/);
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
    // A QID / passport and the customer's consent are required (Repair Acknowledgement, clause 08).
    expect((await t.call('kiosk.submitTradeIn', agent, { customerId: cid, variantId: 'VAR-000001', imei }, idemKey())).body.message).toMatch(/QID or passport/);
    expect((await t.call('kiosk.submitTradeIn', agent, { customerId: cid, variantId: 'VAR-000001', imei, idDocument: '28763400123' }, idemKey())).body.message).toMatch(/consent/);
    // The screen asks for another branch: the server places it at the kiosk anyway.
    const res = await ok(t.call('kiosk.submitTradeIn', agent, {
      customerId: cid, vendorId: 'VND-001', branchId: 'BR-0002', variantId: 'VAR-000001', imei, ...ID,
    }, idemKey()));
    const idRow = (await t.deps.pool.query('select customer_id_document, data_consent_at is not null as consent from public.trade_ins where id = $1', [res.tradeInId])).rows[0];
    expect(idRow).toEqual({ customer_id_document: '28763400123', consent: true });
    const row = (await t.deps.pool.query('select customer_id, vendor_id, branch_id, channel, created_by_staff, status from public.trade_ins where id = $1', [res.tradeInId])).rows[0];
    expect(row).toEqual({ customer_id: cid, vendor_id: 'VND-001', branch_id: 'BR-0001', channel: 'KIOSK', created_by_staff: agentId, status: 'PENDING_TECHNICIAN' });
    // The customer answered nothing: no "customer said", no estimate before the inspection.
    const q = (await t.deps.pool.query(`select condition_answers, estimated_value from public.trade_ins where id = $1`, [res.tradeInId])).rows[0];
    expect(q).toEqual({ condition_answers: {}, estimated_value: null });
    expect(res.estimate).toBeNull();
    // One open trade-in per device, whichever channel.
    const again = await t.call('kiosk.submitTradeIn', agent, { customerId: cid, variantId: 'VAR-000001', imei, ...ID }, idemKey());
    expect(again.body.message).toMatch(/already has an open trade-in/);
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

describe.skipIf(!HAS_DB)('kiosk admin and the whole trade-in at the counter', () => {
  let t: TestApp; let a: Actors; let admin = ''; let adminId = ''; let agent = ''; let cid = '';
  beforeAll(async () => {
    t = await createTestApp(); a = await actors(t);
    // The demo partner pays like Carrefour: MY CLUB credit only.
    await t.deps.pool.query(`delete from public.vendor_payout_methods where vendor_id = 'VND-001'`);
    await t.deps.pool.query(`insert into public.vendor_payout_methods (vendor_id, method, enabled, display_order, updated_by) values ('VND-001', 'CARREFOUR_CLUB_CREDIT', true, 1, 'test')`);
    const made = await ok(t.call('admin.updateStaff', a.sa, { mode: 'CREATE', phone: '55000521', fullName: 'Store Manager Mall', role: 'STORE_MANAGER', email: 'kiosk.admin@staff.example.test' }, idemKey()));
    adminId = String(made.userId); admin = await t.tokenFor(adminId);
    // No branch chosen yet: nothing can be recorded, and the screen gets the list to choose from.
    expect((await ok(t.call('kiosk.context', admin))).branchId).toBe('');
    expect((await t.call('kiosk.findCustomer', admin, { phone: '55000888' })).status).toBe(403);
    await ok(t.call('kiosk.chooseBranch', admin, { branchId: 'BR-0001' }));
    cid = ((await ok(t.call('kiosk.registerCustomer', admin, { fullName: 'Counter Customer', phone: '55000888' }, idemKey()))).customer as { customerId: string }).customerId;
  });
  afterAll(async () => { await t?.close(); });

  it('the store manager creates counter staff for any branch, and nobody else', async () => {
    expect((await ok(t.call('me.context', admin))).portal).toBe('kiosk');
    const made = await ok(t.call('admin.updateStaff', admin, { mode: 'CREATE', phone: '55000522', fullName: 'Agent Mall', role: 'KIOSK_AGENT', branchId: 'BR-0001', username: 'agent.mall' }, idemKey()));
    agent = await t.tokenFor(String(made.userId));
    const me = await ok(t.call('me.context', agent));
    expect((me.branch as { branchId: string }).branchId).toBe('BR-0001');
    const two = await ok(t.call('admin.updateStaff', admin, { mode: 'CREATE', phone: '55000525', fullName: 'Agent Souq', role: 'KIOSK_AGENT', branchId: 'BR-0002', username: 'agent.souq' }, idemKey()));
    expect((await t.deps.pool.query('select vendor_id, branch_id from public.app_users where id = $1', [two.userId])).rows[0]).toEqual({ vendor_id: 'VND-001', branch_id: 'BR-0002' });
    for (const role of ['STORE_MANAGER', 'KIOSK_ADMIN', 'VENDOR_STAFF', 'TECHNICIAN', 'STOCK_MANAGER', 'QM_ADMIN', 'SUPER_ADMIN']) {
      expect((await t.call('admin.updateStaff', admin, { mode: 'CREATE', phone: '55000523', fullName: 'Not Allowed', role, vendorId: 'VND-001', branchId: 'BR-0001', username: 'not.allowed' }, idemKey())).status, role).toBe(403);
    }
    const list = await ok(t.call('admin.staff', admin, {}));
    expect((list.staff as { role: string }[]).every((u) => u.role === 'KIOSK_AGENT')).toBe(true);
    expect((await t.call('admin.staff', agent)).status).toBe(403);
    for (const userId of ['USR-00001', 'USR-00002', 'USR-00003', 'USR-00004', adminId]) {
      expect((await t.call('admin.updateStaff', admin, { userId, username: 'taken.over' }, idemKey())).status, userId).toBe(404);
      expect((await t.call('admin.setStaffPassword', admin, { userId, password: 'Whatever-Pass-2026' })).status, userId).toBeGreaterThanOrEqual(400);
    }
  });

  it('a screen left open on another branch cannot file a device at the wrong one', async () => {
    const r = await t.call('kiosk.submitTradeIn', admin, { customerId: cid, branchId: 'BR-0002', variantId: 'VAR-000001', imei: makeImei(), ...ID }, idemKey());
    expect(r.body.message).toMatch(/changed branch/);
  });

  async function counterTradeIn(who: string) {
    const imei = makeImei();
    const r = await ok(t.call('kiosk.submitTradeIn', who, { customerId: cid, variantId: 'VAR-000001', imei, ...ID }, idemKey()));
    return { tradeInId: String(r.tradeInId), imei };
  }

  it('the staff member inspects at the counter: kiosk trade-ins only, photographs required, the customer\'s answers never shown', async () => {
    const { tradeInId, imei } = await counterTradeIn(agent);
    // Not an online trade-in waiting at the same branch for a technician.
    const online = await submit(t, a.customer, { branchId: 'BR-0001' });
    expect((await t.call('tech.openInspection', agent, { tradeInId: online.tradeInId })).status).toBe(404);
    expect((await t.call('tech.submitOffer', agent, { tradeInId }, idemKey())).status).toBe(403);
    await inspectAtCounter(t, agent, tradeInId, imei, 1);
    expect((await t.call('kiosk.inspectionDone', agent, { tradeInId }, idemKey())).body.message).toMatch(/at least 2 photographs/);
    await ok(t.call('tech.uploadPhotos', agent, { tradeInId, photos: [{ category: 'BACK', dataUrl: PNG }] }));
    const sum = await ok(t.call('tech.summary', agent, { tradeInId }));
    expect(sum.comparison).toEqual([]);
    const done = await ok(t.call('kiosk.inspectionDone', agent, { tradeInId }, idemKey()));
    expect(done.inspectedBy).toBe('Agent Mall');
    const ins = (await t.deps.pool.query(`select i.technician, t.status from public.trade_ins t join public.inspections i on i.id = t.inspection_id where t.id = $1`, [tradeInId])).rows[0];
    expect(ins).toEqual({ technician: 'Agent Mall', status: 'INSPECTION_COMPLETED' });
    // The customer does not agree: the device goes back, the trade-in is cancelled.
    await ok(t.call('kiosk.cancelTradeIn', agent, { tradeInId }, idemKey()));
    expect((await t.deps.pool.query('select status from public.trade_ins where id = $1', [tradeInId])).rows[0].status).toBe('CANCELLED');
  });

  it('completes the trade-in at the counter: the inspection\'s value, no owner approval, device received, MY CLUB receipt and technical report', async () => {
    const before = Number((await t.deps.pool.query(`select count(*)::int as n from public.notifications where audience_type = 'CUSTOMER' and audience_id = $1`, [cid])).rows[0].n);
    const { tradeInId, imei } = await counterTradeIn(agent);
    await inspectAtCounter(t, agent, tradeInId, imei);
    const done = await ok(t.call('kiosk.inspectionDone', agent, { tradeInId }, idemKey()));
    expect((await t.call('kiosk.finishTradeIn', agent, { tradeInId }, idemKey())).body.message).toMatch(/customer agrees/);
    const res = await ok(t.call('kiosk.finishTradeIn', agent, { tradeInId, customerAgreed: true }, idemKey()));
    const row = (await t.deps.pool.query(`select status, channel, final_customer_value::text as v, owner_approved_at is not null as approved, device_received,
      payout_method, customer_ack_status from public.trade_ins where id = $1`, [res.tradeInId])).rows[0];
    expect(row.channel).toBe('KIOSK');
    expect(row.approved).toBe(true);
    expect(row.device_received).toBe(true);
    expect(row.payout_method).toBe('CARREFOUR_CLUB_CREDIT');
    expect(row.customer_ack_status).toBe('PENDING');
    expect(['VOUCHER_ISSUED', 'READY_FOR_COLLECTION']).toContain(row.status);
    expect(Number(row.v)).toBe(res.finalValue);
    expect(res.finalValue).toBe((done.result as { customerValue: number }).customerValue);
    const after = Number((await t.deps.pool.query(`select count(*)::int as n from public.notifications where audience_type = 'CUSTOMER' and audience_id = $1`, [cid])).rows[0].n);
    expect(after).toBe(before);
    // The receipt and the technical report print at the kiosk, with the staff member's name.
    expect((await ok(t.call('docs.get', agent, { type: 'PAYOUT', id: tradeInId }))).document).toBeTruthy();
    const ev = await ok(t.call('docs.get', agent, { type: 'EVALUATION', id: tradeInId }));
    expect((ev.document as { evaluation: { technician: string; photos: number } }).evaluation).toMatchObject({ technician: 'Agent Mall', photos: 2 });
  });

  it('an online trade-in for this branch: the counter finds it by the customer\'s mobile, takes it over, inspects and completes it', async () => {
    const online = await submit(t, a.customer, { branchId: 'BR-0001' });
    const phone = String((await t.deps.pool.query('select c.phone from public.customers c join public.trade_ins t on t.customer_id = c.id where t.id = $1', [online.tradeInId])).rows[0].phone);
    const found = await ok(t.call('kiosk.findCustomer', agent, { phone }));
    expect((found.onlineTradeIns as { tradeInId: string }[]).map((x) => x.tradeInId)).toContain(online.tradeInId);
    const home = await ok(t.call('kiosk.tradeIns', agent, {}));
    expect((home.online as { tradeInId: string }[]).some((x) => x.tradeInId === online.tradeInId)).toBe(true);
    const hist = await ok(t.call('kiosk.history', agent, { query: phone }));
    expect((hist.rows as { ref: string; online?: boolean; resumable: boolean }[]).find((r) => r.ref === online.tradeInId)).toMatchObject({ online: true, resumable: true });
    // The same device typed at the counter points to the online order.
    expect((await t.call('kiosk.submitTradeIn', agent, { customerId: cid, variantId: 'VAR-000001', imei: online.imei, ...ID }, idemKey())).body).toMatchObject({ canTakeOnline: true, openTradeInId: online.tradeInId });
    const took = await ok(t.call('kiosk.takeOnline', agent, { tradeInId: online.tradeInId }));
    expect(took.tradeInId).toBe(online.tradeInId);
    expect((await t.deps.pool.query('select channel from public.trade_ins where id = $1', [online.tradeInId])).rows[0].channel).toBe('KIOSK');
    await inspectAtCounter(t, agent, online.tradeInId, online.imei);
    await ok(t.call('kiosk.inspectionDone', agent, { tradeInId: online.tradeInId }, idemKey()));
    const res = await ok(t.call('kiosk.finishTradeIn', agent, { tradeInId: online.tradeInId, customerAgreed: true }, idemKey()));
    expect(res.tradeInId).toBe(online.tradeInId);
    // The customer ordered for another branch but came to this counter: the order shows here and moves to this counter.
    const elsewhere = await submit(t, a.customer, { branchId: 'BR-0002' });
    const again = await ok(t.call('kiosk.findCustomer', agent, { phone }));
    expect((again.onlineTradeIns as { tradeInId: string; here: boolean }[]).find((x) => x.tradeInId === elsewhere.tradeInId)).toMatchObject({ here: false });
    await ok(t.call('kiosk.takeOnline', agent, { tradeInId: elsewhere.tradeInId }));
    expect((await t.deps.pool.query('select branch_id, channel from public.trade_ins where id = $1', [elsewhere.tradeInId])).rows[0]).toEqual({ branch_id: 'BR-0001', channel: 'KIOSK' });
    // A counter trade-in of another branch is never taken.
    const other = (await t.deps.pool.query(`select id from public.trade_ins where channel = 'KIOSK' and branch_id <> 'BR-0001' limit 1`)).rows[0];
    if (other) expect((await t.call('kiosk.takeOnline', agent, { tradeInId: other.id })).status).toBe(404);
  });

  it('a device that is not in the list: the kiosk admin writes it and its base price; graded and valued as usual', async () => {
    const manual = { brand: 'Nothing', model: 'Phone (3)', storage: '256GB', color: 'White', basePrice: 1500 };
    expect((await t.call('kiosk.submitTradeIn', agent, { customerId: cid, imei: makeImei(), manual, ...ID }, idemKey())).body.message).toMatch(/Only a store manager/);
    expect((await t.call('kiosk.submitTradeIn', admin, { customerId: cid, imei: makeImei(), manual: { ...manual, basePrice: '' }, ...ID }, idemKey())).body.message).toMatch(/base price/);
    const imei = makeImei();
    const r = await ok(t.call('kiosk.submitTradeIn', admin, { customerId: cid, imei, manual, ...ID }, idemKey()));
    const tradeInId = String(r.tradeInId);
    await inspectAtCounter(t, admin, tradeInId, imei);
    const done = await ok(t.call('kiosk.inspectionDone', admin, { tradeInId }, idemKey()));
    const res = await ok(t.call('kiosk.finishTradeIn', admin, { tradeInId, customerAgreed: true }, idemKey()));
    expect(res.finalValue).toBe((done.result as { customerValue: number }).customerValue);
    const row = (await t.deps.pool.query(`select manual_device, manual_base_price::text as b, pricing_source, product_id, model_snapshot, device_received from public.trade_ins where id = $1`, [tradeInId])).rows[0];
    expect(row).toMatchObject({ manual_device: true, b: '1500.00', pricing_source: 'MANUAL', product_id: null, model_snapshot: 'Phone (3)', device_received: true });
    expect((await ok(t.call('docs.get', admin, { type: 'PAYOUT', id: tradeInId }))).document).toBeTruthy();
  });

  it('only the kiosk admin changes the value, and only with a reason', async () => {
    const one = await counterTradeIn(agent);
    await inspectAtCounter(t, agent, one.tradeInId, one.imei);
    const done = await ok(t.call('kiosk.inspectionDone', agent, { tradeInId: one.tradeInId }, idemKey()));
    expect((await t.call('kiosk.finishTradeIn', agent, { tradeInId: one.tradeInId, customerAgreed: true, adjustment: 50, adjustmentReason: 'box' }, idemKey())).body.message).toMatch(/Only a store manager/);
    expect((await t.call('kiosk.finishTradeIn', admin, { tradeInId: one.tradeInId, customerAgreed: true, adjustment: 50 }, idemKey())).body.message).toMatch(/reason/);
    const res = await ok(t.call('kiosk.finishTradeIn', admin, { tradeInId: one.tradeInId, customerAgreed: true, adjustment: -100, adjustmentReason: 'Scratched frame' }, idemKey()));
    expect(res.finalValue).toBe((done.result as { customerValue: number }).customerValue - 100);
    const audit = (await t.deps.pool.query(`select count(*)::int as n from public.audit_logs where object_id = $1 and action = 'MANUAL_PRICE_OVERRIDE'`, [res.tradeInId])).rows[0].n;
    expect(audit).toBe(1);
  });
  it('a device with an unfinished trade-in at this kiosk: the answer names it to continue, and the home list shows it', async () => {
    const { tradeInId, imei } = await counterTradeIn(agent);
    const again = await t.call('kiosk.submitTradeIn', agent, { customerId: cid, variantId: 'VAR-000001', imei, ...ID }, idemKey());
    expect(again.body).toMatchObject({ ok: false, canContinue: true, openTradeInId: tradeInId });
    expect(String(again.body.message)).toMatch(/Continue it/);
    const list = await ok(t.call('kiosk.tradeIns', agent, {}));
    expect((list.tradeIns as { tradeInId: string; status: string }[]).find((r) => r.tradeInId === tradeInId)?.status).toBe('PENDING_TECHNICIAN');
    await ok(t.call('kiosk.cancelTradeIn', agent, { tradeInId, reason: 'test' }, idemKey()));
  });

  it('the stock manager hands a store\'s received devices to Qatar Mobile\'s storekeeper: one confirmation, collected, out of the kiosk store, a receipt to sign', async () => {
    await ok(t.call('stock.saveStore', a.sa, { branchId: 'BR-0001' }));
    expect((await t.call('stock.handovers', agent, { branchId: 'BR-0001' })).status).toBe(403);
    const h = await ok(t.call('stock.handovers', a.sa, { branchId: 'BR-0001' }));
    const devs = h.devices as { tradeInId: string; value: number }[];
    expect(devs.length).toBeGreaterThan(0);
    const ids = devs.map((d) => d.tradeInId);
    expect((await t.call('stock.handover', a.sa, { branchId: 'BR-0001', tradeInIds: ids, storekeeper: '' })).status).toBeGreaterThanOrEqual(400);
    expect((await t.call('stock.handover', a.sa, { branchId: 'BR-0001', tradeInIds: ['TI-NOPE-000001'], storekeeper: 'Rauf Store' })).body.message).toMatch(/not in this store/);
    const r = await ok(t.call('stock.handover', a.sa, { branchId: 'BR-0001', tradeInIds: ids, storekeeper: 'Rauf Store' }));
    const doc = r.handover as { handoverId: string; storekeeper: string; handedOverBy: string; lines: { tradeInId: string; imei: string; status: string }[]; total: number };
    expect(doc.storekeeper).toBe('Rauf Store');
    expect(doc.handedOverBy).toBeTruthy();
    expect(doc.lines.map((l) => l.tradeInId).sort()).toEqual([...ids].sort());
    expect(doc.lines.every((l) => l.status === 'COLLECTED' && l.imei)).toBe(true);
    expect(doc.total).toBe(devs.reduce((n, d) => n + d.value, 0));
    const rows = (await t.deps.pool.query(`select collected_at is not null as collected, collected_by from public.trade_ins where id = any($1::text[])`, [ids])).rows as { collected: boolean; collected_by: string }[];
    expect(rows.every((x) => x.collected && /Rauf Store \(Qatar Mobile storekeeper\)/.test(x.collected_by))).toBe(true);
    const st = await ok(t.call('kiosk.stock', agent, { section: 'RECEIVED_DEVICES' }));
    expect((st.devices as { tradeInId: string }[]).some((d) => ids.includes(d.tradeInId))).toBe(false);
    expect((await t.call('stock.handover', a.sa, { branchId: 'BR-0001', tradeInIds: ids, storekeeper: 'Rauf Store' })).body.message).toMatch(/already handed over/);
    const again = await ok(t.call('stock.handovers', a.sa, { branchId: 'BR-0001' }));
    expect((again.handovers as { handoverId: string; storekeeper: string }[])[0]).toMatchObject({ handoverId: doc.handoverId, storekeeper: 'Rauf Store' });
    expect((await ok(t.call('stock.handoverDoc', a.sa, { handoverId: doc.handoverId }))).handover).toMatchObject({ handoverId: doc.handoverId });
  });
});
