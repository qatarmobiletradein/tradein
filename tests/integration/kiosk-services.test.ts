/**
 * Kiosk phase 2 (owner request 2026-12-18): Repair job cards and Screen protection on a configurable catalogue,
 * and the kiosk's store (received devices, spare parts, protection and packaging).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HAS_DB } from '../helpers/db.js';
import { createTestApp, idemKey, type TestApp } from '../helpers/app.js';
import { actors, ok, type Actors } from '../helpers/flow.js';

describe.skipIf(!HAS_DB)('kiosk services and store', () => {
  let t: TestApp; let a: Actors; let admin = ''; let agent = ''; let other = ''; let cid = '';
  beforeAll(async () => {
    t = await createTestApp(); a = await actors(t);
    const mk = async (phone: string, role: string, branchId: string, username: string) =>
      String((await ok(t.call('admin.updateStaff', a.sa, { mode: 'CREATE', phone, fullName: `Kiosk ${username}`, role, vendorId: 'VND-001', branchId, username }, idemKey()))).userId);
    admin = await t.tokenFor(await mk('55000701', 'KIOSK_ADMIN', 'BR-0001', 'ks.admin'));
    agent = await t.tokenFor(await mk('55000702', 'KIOSK_AGENT', 'BR-0001', 'ks.agent'));
    other = await t.tokenFor(await mk('55000703', 'KIOSK_ADMIN', 'BR-0002', 'ks.other'));
    cid = ((await ok(t.call('kiosk.registerCustomer', agent, { fullName: 'Service Customer', phone: '55000799' }, idemKey()))).customer as { customerId: string }).customerId;
  });
  afterAll(async () => { await t?.close(); });

  let glass = ''; let screenPart = ''; let glassItem = '';
  it('the catalogue and the store are configurable: platform admin for every kiosk, kiosk admin for their own', async () => {
    glass = String((await ok(t.call('admin.saveKioskStockItem', a.sa, { section: 'PROTECTION', name: 'Tempered glass 6.1"', sellPrice: 40, unitCost: 8, lowStockLevel: 2 }))).stockItemId);
    screenPart = String((await ok(t.call('kiosk.saveStockItem', admin, { section: 'SPARE_PARTS', name: 'iPhone 13 screen', sellPrice: 350, unitCost: 220 }))).stockItemId);
    glassItem = String((await ok(t.call('admin.saveKioskServiceItem', a.sa, { service: 'SCREEN_PROTECTION', name: 'Glass protector fitted', price: 60, stockItemId: glass, warrantyDays: 30 }))).itemId);
    // A kiosk admin cannot change an item that is set for every kiosk, nor another kiosk's item; an agent cannot configure.
    expect((await t.call('kiosk.saveServiceItem', admin, { itemId: glassItem, price: 1 })).body.message).toMatch(/every kiosk/);
    expect((await t.call('kiosk.saveStockItem', other, { stockItemId: screenPart, sellPrice: 1 })).body.message).toMatch(/not found/);
    expect((await t.call('kiosk.saveStockItem', agent, { section: 'PROTECTION', name: 'Case' })).status).toBe(403);
    // The other kiosk does not see this kiosk's own part.
    const mine = await ok(t.call('kiosk.stock', other, { section: 'SPARE_PARTS' }));
    expect((mine.items as { stockItemId: string }[]).some((i) => i.stockItemId === screenPart)).toBe(false);
  });

  it('stock is received into the kiosk store; a sale takes it out; the admin corrects with a reason', async () => {
    await ok(t.call('kiosk.moveStock', agent, { stockItemId: glass, quantity: 5, reason: 'RECEIVED' }));
    await ok(t.call('kiosk.moveStock', agent, { stockItemId: screenPart, quantity: 1, reason: 'RECEIVED' }));
    expect((await t.call('kiosk.moveStock', agent, { stockItemId: glass, quantity: -1, reason: 'ADJUSTMENT', note: 'x' })).body.message).toMatch(/Only the kiosk admin/);
    expect((await t.call('kiosk.createOrder', agent, { service: 'SCREEN_PROTECTION', customerId: cid, lines: [{ itemId: glassItem, quantity: 2 }] }, idemKey())).body.message).toMatch(/cash or card/);
    const sale = await ok(t.call('kiosk.createOrder', agent, { service: 'SCREEN_PROTECTION', customerId: cid, paymentMethod: 'CARD', lines: [{ itemId: glassItem, quantity: 2 }] }, idemKey()));
    expect(sale.order).toMatchObject({ status: 'COMPLETED', total: 120, paymentMethod: 'CARD' });
    const st = await ok(t.call('kiosk.stock', agent, { section: 'PROTECTION' }));
    expect((st.items as { stockItemId: string; quantity: number }[]).find((i) => i.stockItemId === glass)!.quantity).toBe(3);
    expect((await t.call('kiosk.createOrder', agent, { service: 'SCREEN_PROTECTION', customerId: cid, paymentMethod: 'CASH', lines: [{ itemId: glassItem, quantity: 9 }] }, idemKey())).body.message).toMatch(/Not enough/);
    // Refund: kiosk admin only, the stock comes back.
    const oid = (sale.order as { orderId: string }).orderId;
    expect((await t.call('kiosk.updateOrder', agent, { orderId: oid, status: 'CANCELLED', note: 'refund' }, idemKey())).body.message).toMatch(/Only the kiosk admin/);
    await ok(t.call('kiosk.updateOrder', admin, { orderId: oid, status: 'CANCELLED', note: 'refund' }, idemKey()));
    const st2 = await ok(t.call('kiosk.stock', agent, { section: 'PROTECTION' }));
    expect((st2.items as { stockItemId: string; quantity: number }[]).find((i) => i.stockItemId === glass)!.quantity).toBe(5);
  });

  it('a repair is a manual job card: problem, diagnosis with labour and parts from the store, customer agrees, delivered and paid', async () => {
    expect((await t.call('kiosk.createOrder', agent, { service: 'REPAIR', customerId: cid, device: 'iPhone 13' }, idemKey())).body.message).toMatch(/problem/);
    const job = await ok(t.call('kiosk.createOrder', agent, { service: 'REPAIR', customerId: cid, device: 'iPhone 13', imei: '490154203237518', complaint: 'Screen cracked, touch not working' }, idemKey()));
    const oid = (job.order as { orderId: string }).orderId;
    expect((job.order as { status: string }).status).toBe('RECEIVED');
    const dx = await ok(t.call('kiosk.diagnoseOrder', agent, { orderId: oid, diagnosis: 'Display assembly damaged', labourDescription: 'Screen replacement', labourPrice: 100, parts: [{ stockItemId: screenPart, quantity: 1 }] }));
    expect(dx.order).toMatchObject({ status: 'DIAGNOSED', total: 450, diagnosedBy: 'Kiosk ks.agent' });
    // The part leaves the store only when the customer agrees.
    let sp = await ok(t.call('kiosk.stock', agent, { section: 'SPARE_PARTS' }));
    expect((sp.items as { stockItemId: string; quantity: number }[]).find((i) => i.stockItemId === screenPart)!.quantity).toBe(1);
    await ok(t.call('kiosk.updateOrder', agent, { orderId: oid, status: 'IN_PROGRESS' }, idemKey()));
    sp = await ok(t.call('kiosk.stock', agent, { section: 'SPARE_PARTS' }));
    expect((sp.items as { stockItemId: string; quantity: number }[]).find((i) => i.stockItemId === screenPart)!.quantity).toBe(0);
    expect((await t.call('kiosk.diagnoseOrder', agent, { orderId: oid, diagnosis: 'again', labourPrice: 1 })).body.message).toMatch(/already agreed/);
    await ok(t.call('kiosk.updateOrder', agent, { orderId: oid, status: 'READY' }, idemKey()));
    expect((await t.call('kiosk.updateOrder', agent, { orderId: oid, status: 'DELIVERED' }, idemKey())).body.message).toMatch(/cash or card/);
    const done = await ok(t.call('kiosk.updateOrder', agent, { orderId: oid, status: 'DELIVERED', paymentMethod: 'CASH' }, idemKey()));
    expect(done.order).toMatchObject({ status: 'DELIVERED', paymentMethod: 'CASH', total: 450 });
    const one = await ok(t.call('kiosk.order', agent, { orderId: oid }));
    expect((one.order as { lines: { kind: string }[] }).lines.map((l) => l.kind)).toEqual(['LABOUR', 'PART']);
    // Another kiosk never sees it.
    expect((await t.call('kiosk.order', other, { orderId: oid })).status).toBe(404);
    const moves = await ok(t.call('kiosk.stockMoves', agent, {}));
    expect((moves.moves as { reason: string }[]).map((m) => m.reason)).toContain('REPAIR');
  });

  it('the received-devices section lists the trade-in devices received at the kiosk', async () => {
    const r = await ok(t.call('kiosk.stock', agent, { section: 'RECEIVED_DEVICES' }));
    expect(Array.isArray(r.devices)).toBe(true);
  });
  it('a barcode stock count: anyone counts, the kiosk admin applies the differences as recorded corrections', async () => {
    const box = String((await ok(t.call('kiosk.saveStockItem', admin, { section: 'PROTECTION', name: 'Phone case box', sku: '6291234567890', sellPrice: 30 }))).stockItemId);
    await ok(t.call('kiosk.moveStock', agent, { stockItemId: box, quantity: 4, reason: 'RECEIVED' }));
    const before = await ok(t.call('kiosk.stock', agent, { section: 'PROTECTION' }));
    const items = before.items as { stockItemId: string; quantity: number; sku: string }[];
    expect(items.find((i) => i.stockItemId === box)?.sku).toBe('6291234567890');
    const counts = items.map((i) => ({ stockItemId: i.stockItemId, counted: i.stockItemId === box ? 3 : i.quantity }));
    const pre = await ok(t.call('kiosk.stockCount', agent, { section: 'PROTECTION', counts }));
    expect(pre.differences).toBe(1); expect(pre.applied).toBe(false);
    expect((await t.call('kiosk.stockCount', agent, { section: 'PROTECTION', counts, apply: true })).body.message).toMatch(/Only the kiosk admin/);
    const done = await ok(t.call('kiosk.stockCount', admin, { section: 'PROTECTION', counts, apply: true, note: 'month end' }));
    expect(done.message).toMatch(/1 item corrected/);
    const after = await ok(t.call('kiosk.stock', agent, { section: 'PROTECTION' }));
    expect((after.items as { stockItemId: string; quantity: number }[]).find((i) => i.stockItemId === box)?.quantity).toBe(3);
    const mv = await ok(t.call('kiosk.stockMoves', admin, { stockItemId: box }));
    expect((mv.moves as { note: string; change: number }[])[0]).toMatchObject({ change: -1, note: 'Stock count: month end' });
    const again = await ok(t.call('kiosk.stockCount', admin, { section: 'PROTECTION', counts, apply: true }));
    expect(again.message).toMatch(/matches/);
  });
  it('at a Carrefour kiosk the customer pays at the Carrefour POS counter; the staff record the POS receipt number', async () => {
    const glassItem2 = String((await ok(t.call('kiosk.saveServiceItem', admin, { service: 'SCREEN_PROTECTION', name: 'Back film', price: 25 }))).itemId);
    const sale = (pm: Record<string, string>) => t.call('kiosk.createOrder', agent, { service: 'SCREEN_PROTECTION', customerId: cid, lines: [{ itemId: glassItem2, quantity: 1 }], ...pm }, idemKey());
    expect((await sale({ paymentMethod: 'PARTNER_POS', paymentReference: 'X1' })).body.message).toMatch(/cash or card/);
    const old = (await t.deps.pool.query(`select name from public.vendors where id = 'VND-001'`)).rows[0].name;
    await t.deps.pool.query(`update public.vendors set name = 'Carrefour (test)' where id = 'VND-001'`);
    try {
      expect((await sale({ paymentMethod: 'CASH' })).body.message).toMatch(/Carrefour POS/);
      expect((await sale({ paymentMethod: 'PARTNER_POS' })).body.message).toMatch(/receipt number/);
      const ok1 = await ok(sale({ paymentMethod: 'PARTNER_POS', paymentReference: 'POS-7781' }));
      expect(ok1.order).toMatchObject({ paymentMethod: 'PARTNER_POS', paymentReference: 'POS-7781' });
    } finally { await t.deps.pool.query(`update public.vendors set name = $1 where id = 'VND-001'`, [old]); }
  });
});
