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
    const manager = async (phone: string, branchId: string, username: string) => {
      const token = await t.tokenFor(await mk(phone, 'STORE_MANAGER', '', username));
      await ok(t.call('kiosk.chooseBranch', token, { branchId }));
      return token;
    };
    admin = await manager('55000701', 'BR-0001', 'ks.admin');
    agent = await t.tokenFor(await mk('55000702', 'KIOSK_AGENT', 'BR-0001', 'ks.agent'));
    other = await manager('55000703', 'BR-0002', 'ks.other');
    cid = ((await ok(t.call('kiosk.registerCustomer', agent, { fullName: 'Service Customer', phone: '55000799' }, idemKey()))).customer as { customerId: string }).customerId;
  });
  afterAll(async () => { await t?.close(); });

  let glass = ''; let screenPart = ''; let sm = ''; let cust2 = '';
  it('only the stock manager changes stock: stores, sections, items with an opening quantity, bulk spare parts', async () => {
    sm = await t.tokenFor(String((await ok(t.call('admin.updateStaff', a.sa, { mode: 'CREATE', phone: '55000709', fullName: 'Stock Manager', role: 'STOCK_MANAGER', username: 'stock.mgr' }, idemKey()))).userId));
    await ok(t.call('stock.saveStore', sm, { branchId: 'BR-0001', name: 'Kiosk 1 store' }));
    await ok(t.call('stock.saveStore', sm, { branchId: 'BR-0002', name: 'Kiosk 2 store' }));
    const sec = await ok(t.call('stock.saveSection', sm, { name: 'Accessories', kind: 'OTHER' }));
    expect(String(sec.sectionId)).toMatch(/^SEC-/);
    glass = String((await ok(t.call('stock.saveItem', sm, { section: 'PROTECTION', name: 'Screen Protector – Matte', sku: 'QM-SP-M', sellPrice: 150, unitCost: 20, lowStockLevel: 2,
      opening: [{ branchId: 'BR-0001', quantity: 5 }] }))).stockItemId);
    const bulk = await ok(t.call('stock.bulkItems', sm, { section: 'SPARE_PARTS', branchId: 'BR-0001', rows: [
      { name: 'iPhone 13 screen', sku: 'SP-IP13-SCR', brand: 'Orbit (fictional)', collection: 'Smartphones', model: 'iPhone 13', sellPrice: 350, unitCost: 220, quantity: 1 },
      { name: 'Galaxy S22 battery', sku: 'SP-S22-BAT', brandId: 'BRD-001', collection: 'SMARTPHONE', model: 'Galaxy S22', sellPrice: 120, quantity: 3 },
    ] }));
    expect(bulk).toMatchObject({ added: 2, units: 4 });
    // The same SKU again adds the quantity to the existing item.
    expect(await ok(t.call('stock.bulkItems', sm, { branchId: 'BR-0001', rows: [{ sku: 'sp-s22-bat', quantity: 2 }] }))).toMatchObject({ added: 0, updated: 1 });
    const items = await ok(t.call('stock.items', sm, { section: 'SPARE_PARTS' }));
    const part = (items.items as { stockItemId: string; sku: string; brand: string; collection: string; quantity: number }[]).find((i) => i.sku === 'SP-S22-BAT')!;
    expect(part).toMatchObject({ brandId: 'BRD-001', collection: 'SMARTPHONE', quantity: 5 });
    screenPart = (items.items as { stockItemId: string; sku: string }[]).find((i) => i.sku === 'SP-IP13-SCR')!.stockItemId;
    // The stock manager changes the prices (selling price and cost) of any item.
    await ok(t.call('stock.saveItem', sm, { stockItemId: glass, sellPrice: 160, unitCost: 22 }));
    const g2 = ((await ok(t.call('stock.items', sm, { section: 'PROTECTION' }))).items as { stockItemId: string; sellPrice: number; unitCost: number }[]).find((i) => i.stockItemId === glass)!;
    expect(g2).toMatchObject({ sellPrice: 160, unitCost: 22 });
    await ok(t.call('stock.saveItem', sm, { stockItemId: glass, sellPrice: 150 }));
    // Kiosks see their store only; they cannot change stock.
    for (const action of ['stock.saveItem', 'stock.purchase', 'stock.transfer', 'stock.count', 'stock.handover']) {
      expect((await t.call(action, admin, { section: 'PROTECTION', name: 'x', branchId: 'BR-0001' })).status).toBeGreaterThanOrEqual(400);
    }
    expect((await t.call('kiosk.saveStockItem', admin, { section: 'PROTECTION', name: 'Case' })).status).toBe(404);
    const st = await ok(t.call('kiosk.stock', agent, { section: 'PROTECTION' }));
    expect((st.items as { stockItemId: string; quantity: number }[]).find((i) => i.stockItemId === glass)!.quantity).toBe(5);
    expect(st.canManage).toBe(false);
  });

  it('purchase, transfer between stores and a barcode stock count, each recorded', async () => {
    const pu = await ok(t.call('stock.purchase', sm, { branchId: 'BR-0001', supplier: 'Supplier', reference: 'INV-1', lines: [{ stockItemId: glass, quantity: 4, unitCost: 18 }] }));
    expect(String(pu.purchaseId)).toMatch(/^KPU-/);
    expect((await t.call('stock.transfer', sm, { fromBranchId: 'BR-0001', toBranchId: 'BR-0002', lines: [{ stockItemId: glass, quantity: 50 }] })).body.message).toMatch(/Not enough/);
    const tr = await ok(t.call('stock.transfer', sm, { fromBranchId: 'BR-0001', toBranchId: 'BR-0002', lines: [{ stockItemId: glass, quantity: 3 }] }));
    expect(String(tr.transferId)).toMatch(/^KTR-/);
    const store = await ok(t.call('stock.store', sm, { branchId: 'BR-0001', section: 'PROTECTION' }));
    const lines = store.items as { stockItemId: string; quantity: number }[];
    expect(lines.find((i) => i.stockItemId === glass)!.quantity).toBe(6);
    const counts = lines.map((i) => ({ stockItemId: i.stockItemId, counted: i.stockItemId === glass ? 5 : i.quantity }));
    expect((await ok(t.call('stock.count', sm, { branchId: 'BR-0001', section: 'PROTECTION', counts }))).differences).toBe(1);
    expect((await ok(t.call('stock.count', sm, { branchId: 'BR-0001', section: 'PROTECTION', counts, apply: true, note: 'month end' }))).message).toMatch(/1 item corrected/);
    const mv = await ok(t.call('stock.moves', sm, { branchId: 'BR-0001', stockItemId: glass }));
    expect((mv.moves as { reason: string; note: string }[]).map((m) => m.reason)).toEqual(['COUNT', 'TRANSFER_OUT', 'PURCHASE', 'PURCHASE']);
    const dash = await ok(t.call('stock.dashboard', sm, {}));
    expect((dash.stores as { branchId: string; units: number }[]).find((s) => s.branchId === 'BR-0002')!.units).toBe(3);
    expect((await t.call('stock.dashboard', agent, {})).status).toBe(403);
  });

  it('a purchase order: draft, sent, received in two deliveries, only received quantities enter the store', async () => {
    const before = ((await ok(t.call('stock.store', sm, { branchId: 'BR-0002', section: 'SPARE_PARTS' }))).items as { stockItemId: string; quantity: number }[])
      .find((i) => i.stockItemId === screenPart)?.quantity ?? 0;
    const po = await ok(t.call('stock.savePurchaseOrder', sm, { supplier: 'Doha Parts Trading', branchId: 'BR-0002', expectedDate: '2026-12-30',
      lines: [{ stockItemId: screenPart, quantity: 5, unitCost: 200 }, { stockItemId: glass, quantity: 10 }] }));
    const o = po.order as { poId: string; status: string; total: number; lines: unknown[] };
    expect(o).toMatchObject({ status: 'DRAFT', total: 1000 + 10 * 18, expectedDate: '2026-12-30' });
    expect(o.poId).toMatch(/^PO-/);
    expect((await t.call('stock.receivePurchaseOrder', sm, { poId: o.poId, lines: [{ stockItemId: screenPart, quantity: 1 }] }, idemKey())).body.message).toMatch(/Send the purchase order/);
    await ok(t.call('stock.savePurchaseOrder', sm, { poId: o.poId, supplier: 'Doha Parts Trading', branchId: 'BR-0002', lines: [{ stockItemId: screenPart, quantity: 6, unitCost: 200 }] }));
    expect((await ok(t.call('stock.sendPurchaseOrder', sm, { poId: o.poId }, idemKey()))).order).toMatchObject({ status: 'SENT', total: 1200 });
    expect((await t.call('stock.savePurchaseOrder', sm, { poId: o.poId, supplier: 'X', branchId: 'BR-0002', lines: [{ stockItemId: screenPart, quantity: 1 }] })).body.message).toMatch(/Only a draft/);
    expect((await t.call('stock.receivePurchaseOrder', sm, { poId: o.poId, lines: [{ stockItemId: screenPart, quantity: 7 }] }, idemKey())).body.message).toMatch(/only 6 outstanding/);
    const r1 = await ok(t.call('stock.receivePurchaseOrder', sm, { poId: o.poId, reference: 'DN-1', lines: [{ stockItemId: screenPart, quantity: 4 }] }, idemKey()));
    expect(r1.order).toMatchObject({ status: 'PARTIAL', received: 4, ordered: 6 });
    let q = ((await ok(t.call('stock.store', sm, { branchId: 'BR-0002', section: 'SPARE_PARTS' }))).items as { stockItemId: string; quantity: number }[]).find((i) => i.stockItemId === screenPart)!.quantity;
    expect(q).toBe(before + 4);
    const dash = await ok(t.call('stock.dashboard', sm, {}));
    expect((dash.purchaseOrders as { poId: string }[]).some((x) => x.poId === o.poId)).toBe(true);
    const r2 = await ok(t.call('stock.receivePurchaseOrder', sm, { poId: o.poId, lines: [{ stockItemId: screenPart, quantity: 2 }] }, idemKey()));
    expect(r2.order).toMatchObject({ status: 'RECEIVED' });
    q = ((await ok(t.call('stock.store', sm, { branchId: 'BR-0002', section: 'SPARE_PARTS' }))).items as { stockItemId: string; quantity: number }[]).find((i) => i.stockItemId === screenPart)!.quantity;
    expect(q).toBe(before + 6);
    expect((await t.call('stock.closePurchaseOrder', sm, { poId: o.poId, reason: 'x y' })).body.message).toMatch(/already closed/);
    // A second order is cancelled before anything arrives; the kiosk cannot see purchase orders.
    const p2 = await ok(t.call('stock.savePurchaseOrder', sm, { supplier: 'Other', branchId: 'BR-0001', lines: [{ stockItemId: glass, quantity: 3 }] }));
    const id2 = (p2.order as { poId: string }).poId;
    expect((await ok(t.call('stock.closePurchaseOrder', sm, { poId: id2, reason: 'Ordered by mistake' }))).order).toMatchObject({ status: 'CANCELLED' });
    expect((await t.call('stock.purchaseOrders', admin, {})).status).toBe(403);
    // Put the part's cost back for the tests that follow.
    await ok(t.call('stock.saveItem', sm, { stockItemId: screenPart, unitCost: 220 }));
  });

  it('purchase order lines are barcode, name, quantity, cost (optional) and price: a new barcode becomes a product', async () => {
    const po = await ok(t.call('stock.savePurchaseOrder', sm, { supplier: 'Doha Parts Trading', branchId: 'BR-0002', section: 'SPARE_PARTS',
      lines: [{ sku: 'NEW-PO-0001', name: 'iPhone 15 battery', quantity: 4, sellPrice: 180 }, { sku: 'NEW-PO-0002', name: 'x', quantity: 1, sellPrice: 1 }].slice(0, 1) }));
    const o = po.order as { poId: string; lines: { stockItemId: string; sku: string; sellPrice: number | null; unitCost: number | null }[] };
    expect(o.lines[0]).toMatchObject({ sku: 'NEW-PO-0001', sellPrice: 180, unitCost: null });
    expect((await t.call('stock.savePurchaseOrder', sm, { supplier: 'Doha Parts Trading', branchId: 'BR-0002', lines: [{ sku: 'NEW-PO-0003', quantity: 1 }] })).body.message).toMatch(/Line 1: a new barcode needs the product name/);
    await ok(t.call('stock.sendPurchaseOrder', sm, { poId: o.poId }));
    await ok(t.call('stock.receivePurchaseOrder', sm, { poId: o.poId, lines: [{ stockItemId: o.lines[0]!.stockItemId, quantity: 4 }] }, idemKey()));
    const it2 = ((await ok(t.call('stock.items', sm, { section: 'SPARE_PARTS' }))).items as { sku: string; sellPrice: number; quantity: number }[]).find((i) => i.sku === 'NEW-PO-0001')!;
    expect(it2).toMatchObject({ sellPrice: 180, quantity: 4 });
    // A direct purchase by barcode with a new selling price updates the product.
    await ok(t.call('stock.purchase', sm, { branchId: 'BR-0002', lines: [{ sku: 'NEW-PO-0001', quantity: 1, unitCost: 90, sellPrice: 190 }] }, idemKey()));
    const it3 = ((await ok(t.call('stock.items', sm, { section: 'SPARE_PARTS' }))).items as { sku: string; sellPrice: number; unitCost: number; quantity: number }[]).find((i) => i.sku === 'NEW-PO-0001')!;
    expect(it3).toMatchObject({ sellPrice: 190, unitCost: 90, quantity: 5 });
  });

  it('products export to Excel and import back: a barcode that exists is updated, a new one added', async () => {
    const ex = await ok(t.call('stock.exportItems', sm, { section: 'SPARE_PARTS', format: 'xlsx' }));
    expect(ex.fileName).toMatch(/^products-\d{8}\.xlsx$/);
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(String(ex.base64), 'base64') as unknown as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    let hr = 0; ws.eachRow((r, n) => { if (!hr && r.values && (r.values as unknown[]).includes('Barcode')) hr = n; });
    expect(hr).toBeGreaterThan(0);
    const heads = (ws.getRow(hr).values as unknown[]);
    const col = (h: string) => heads.indexOf(h);
    ws.eachRow((r, n) => { if (n > hr && r.getCell(col('Barcode')).value === 'NEW-PO-0001') r.getCell(col('Selling price (QAR)')).value = 199; });
    const add = ws.addRow([]); add.getCell(col('Barcode')).value = 'NEW-XL-0001'; add.getCell(col('Name')).value = 'Galaxy A55 screen'; add.getCell(col('Selling price (QAR)')).value = 320;
    const file = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
    const im = await ok(t.call('stock.importItems', sm, { file, fileName: 'p.xlsx', section: 'SPARE_PARTS' }));
    expect(im.added).toBe(1);
    const items = (await ok(t.call('stock.items', sm, { section: 'SPARE_PARTS' }))).items as { sku: string; sellPrice: number; quantity: number }[];
    expect(items.find((i) => i.sku === 'NEW-PO-0001')).toMatchObject({ sellPrice: 199, quantity: 5 });
    expect(items.find((i) => i.sku === 'NEW-XL-0001')).toMatchObject({ sellPrice: 320, quantity: 0 });
    const csv = Buffer.from('Barcode,Name,Selling price,Quantity\r\nNEW-CSV-1,USB-C cable,25,10\r\n').toString('base64');
    expect((await ok(t.call('stock.importItems', sm, { file: csv, fileName: 'p.csv', section: 'SPARE_PARTS', branchId: 'BR-0002' }))).units).toBe(10);
    expect((await t.call('stock.exportItems', admin, {})).status).toBe(403);
  });

  it('screen protection: product from the store, device and IMEI, slip first, paid at the POS, then 3 replacements in a year at 20 QAR', async () => {
    const imei = '490154203237518';
    const q = await ok(t.call('kiosk.protectionQuote', agent, { customerId: cid, imei }));
    expect((q.items as { stockItemId: string }[]).some((i) => i.stockItemId === glass)).toBe(true);
    expect(q.plan).toBeNull();
    const base = { service: 'SCREEN_PROTECTION', customerId: cid, stockItemId: glass, device: 'iPhone 13' };
    expect((await t.call('kiosk.createOrder', agent, { ...base }, idemKey())).body.message).toMatch(/IMEI/);
    expect((await t.call('kiosk.createOrder', agent, { ...base, imei, replacement: true }, idemKey())).body.message).toMatch(/no protection plan/);
    const o1 = await ok(t.call('kiosk.createOrder', agent, { ...base, imei }, idemKey()));
    expect(o1.order).toMatchObject({ status: 'AWAITING_PAYMENT', total: 150, next: ['COMPLETED', 'CANCELLED'], posCode: '2000011095659', posName: 'QM Screen protection' });
    const id1 = (o1.order as { orderId: string }).orderId;
    // Nothing leaves the store until it is paid.
    const before = (await ok(t.call('kiosk.stock', agent, { section: 'PROTECTION' }))).items as { stockItemId: string; quantity: number }[];
    const q0 = before.find((i) => i.stockItemId === glass)!.quantity;
    expect((await t.call('kiosk.updateOrder', agent, { orderId: id1, status: 'COMPLETED' }, idemKey())).body.message).toMatch(/receipt number/);
    expect((await t.call('kiosk.updateOrder', agent, { orderId: id1, status: 'COMPLETED', paymentMethod: 'CASH', paymentReference: 'x' }, idemKey())).body.message).toMatch(/Carrefour POS/);
    const paid = await ok(t.call('kiosk.updateOrder', agent, { orderId: id1, status: 'COMPLETED', paymentReference: 'POS-7781' }, idemKey()));
    expect(paid.order).toMatchObject({ status: 'COMPLETED', paymentMethod: 'PARTNER_POS', paymentReference: 'POS-7781' });
    // The cost of the day stays on the sale (sales analysis).
    const kept = (await t.deps.pool.query('select l.unit_cost::float8 as c, s.unit_cost::float8 as now from public.kiosk_order_lines l join public.kiosk_stock_items s on s.id = l.stock_item_id where l.order_id = $1', [id1])).rows[0];
    expect(kept.c).toBeGreaterThan(0); expect(kept.c).toBe(kept.now);
    const after = (await ok(t.call('kiosk.stock', agent, { section: 'PROTECTION' }))).items as { stockItemId: string; quantity: number }[];
    expect(after.find((i) => i.stockItemId === glass)!.quantity).toBe(q0 - 1);
    const q2 = await ok(t.call('kiosk.protectionQuote', agent, { customerId: cid, imei }));
    expect(q2.plan).toMatchObject({ used: 0, allowed: 3, left: 3, price: 20 });
    // Another IMEI: no discount.
    expect((await ok(t.call('kiosk.protectionQuote', agent, { customerId: cid, imei: '356938035643809' }))).plan).toBeNull();
    const r1 = await ok(t.call('kiosk.createOrder', agent, { ...base, imei, replacement: true }, idemKey()));
    expect(r1.order).toMatchObject({ total: 20, replacement: true });
    await ok(t.call('kiosk.updateOrder', agent, { orderId: (r1.order as { orderId: string }).orderId, status: 'COMPLETED', paymentReference: 'POS-7782' }, idemKey()));
    expect((await ok(t.call('kiosk.protectionQuote', agent, { customerId: cid, imei }))).plan).toMatchObject({ used: 1, left: 2 });
    // An unpaid slip is cancelled with a reason.
    const o3 = await ok(t.call('kiosk.createOrder', agent, { ...base, imei: '356938035643809' }, idemKey()));
    await ok(t.call('kiosk.updateOrder', agent, { orderId: (o3.order as { orderId: string }).orderId, status: 'CANCELLED', note: 'customer left' }, idemKey()));
    void cust2;
  });

  it('the replacement price is the product\'s: a fold film plans 40 QAR replacements, tempered glass has no plan (no warranty)', async () => {
    const mk = async (name: string, price: number, rep: number | '') => String((await ok(t.call('stock.saveItem', sm, { section: 'PROTECTION', name, sellPrice: price, replacementPrice: rep,
      opening: [{ branchId: 'BR-0001', quantity: 5 }] }))).stockItemId);
    const fold = await mk('Fold film (Clear, Matte or Privacy)', 200, 40);
    const tg = await mk('Tempered Glass Protector', 80, '');
    const items = (await ok(t.call('kiosk.protectionQuote', agent, { customerId: cid }))).items as { stockItemId: string; replacementPrice: number | null }[];
    expect(items.find((i) => i.stockItemId === fold)?.replacementPrice).toBe(40);
    expect(items.find((i) => i.stockItemId === tg)?.replacementPrice).toBeNull();
    const sell = async (stockItemId: string, imei: string, ref: string) => {
      const o = await ok(t.call('kiosk.createOrder', agent, { service: 'SCREEN_PROTECTION', customerId: cid, stockItemId, device: 'Galaxy Z Fold7', imei }, idemKey()));
      return ok(t.call('kiosk.updateOrder', agent, { orderId: (o.order as { orderId: string }).orderId, status: 'COMPLETED', paymentReference: ref }, idemKey()));
    };
    const f = await sell(fold, '353456789012348', 'POS-8001');
    expect(f.order).toMatchObject({ total: 200, itemReplacementPrice: 40, plan: { allowed: 3, price: 40 } });
    expect((await ok(t.call('kiosk.protectionQuote', agent, { customerId: cid, imei: '353456789012348' }))).plan).toMatchObject({ price: 40 });
    const g = await sell(tg, '356938035643809', 'POS-8002');
    expect(g.order).toMatchObject({ total: 80, itemReplacementPrice: null, plan: null });
    expect((await ok(t.call('kiosk.protectionQuote', agent, { customerId: cid, imei: '356938035643809' }))).plan).toBeNull();
    expect((await t.call('kiosk.createOrder', agent, { service: 'SCREEN_PROTECTION', customerId: cid, stockItemId: tg, device: 'x y', imei: '353456789012348', replacement: true }, idemKey())).body.message).toMatch(/no replacement plan/);
  });

  it('a repair is a manual job card: problem, diagnosis with labour and parts from the store, customer agrees, paid at the POS', async () => {
    expect((await t.call('kiosk.createOrder', agent, { service: 'REPAIR', customerId: cid, device: 'iPhone 13' }, idemKey())).body.message).toMatch(/problem/);
    const job = await ok(t.call('kiosk.createOrder', agent, { service: 'REPAIR', customerId: cid, device: 'iPhone 13', imei: '490154203237518', complaint: 'Screen cracked, touch not working' }, idemKey()));
    const oid = (job.order as { orderId: string }).orderId;
    expect(job.order).toMatchObject({ status: 'RECEIVED', posCode: '2000011095666', posName: 'QM Electronic repair service' });
    // Every line is an item of the list; free text and old-style labour are refused.
    expect((await t.call('kiosk.diagnoseOrder', agent, { orderId: oid, diagnosis: 'Display damaged', labourDescription: 'Anything', labourPrice: 100 })).body.message).toMatch(/Choose the item from the list/);
    expect((await t.call('kiosk.diagnoseOrder', agent, { orderId: oid, diagnosis: 'Display damaged', lines: [{ amount: 100 }] })).body.message).toMatch(/Line 1: choose the item/);
    const list = (await ok(t.call('kiosk.repairItems', agent, {}))).items as { type: string; name: string; stockItemId: string; quantity: number | null }[];
    expect(list[0]).toMatchObject({ type: 'SERVICE', name: 'Service', quantity: null });
    expect(list.some((i) => i.stockItemId === screenPart)).toBe(true);
    expect(list.some((i) => i.stockItemId === glass)).toBe(false);
    const service = list[0]!.stockItemId;
    const dxOf = (lines: unknown[]) => t.call('kiosk.diagnoseOrder', agent, { orderId: oid, diagnosis: 'Display assembly damaged', remark: 'Customer is a regular', lines });
    expect((await dxOf([{ stockItemId: service }])).body.message).toMatch(/enter the amount for "Service"/);
    expect((await dxOf([{ stockItemId: glass, amount: 50 }])).body.message).toMatch(/Screen protection/);
    expect((await dxOf([{ stockItemId: screenPart, quantity: 1, amount: 0 }])).body.message).toMatch(/amount the customer pays/);
    const dx = await ok(dxOf([{ stockItemId: service, quantity: 5, amount: 100 }, { stockItemId: screenPart, quantity: 1, amount: 0 }]));
    // A service has no quantity; a part at 0 is included in it.
    expect(dx.order).toMatchObject({ status: 'DIAGNOSED', total: 100, diagnosedBy: 'Kiosk ks.agent', remark: 'Customer is a regular',
      lines: [{ kind: 'ITEM', name: 'Service', quantity: 1, lineTotal: 100 }, { kind: 'PART', name: 'iPhone 13 screen', quantity: 1, lineTotal: 0 }] });
    let sp = await ok(t.call('kiosk.stock', agent, { section: 'SPARE_PARTS' }));
    expect((sp.items as { stockItemId: string; quantity: number }[]).find((i) => i.stockItemId === screenPart)!.quantity).toBe(1);
    await ok(t.call('kiosk.updateOrder', agent, { orderId: oid, status: 'IN_PROGRESS' }, idemKey()));
    sp = await ok(t.call('kiosk.stock', agent, { section: 'SPARE_PARTS' }));
    expect((sp.items as { stockItemId: string; quantity: number }[]).find((i) => i.stockItemId === screenPart)!.quantity).toBe(0);
    await ok(t.call('kiosk.updateOrder', agent, { orderId: oid, status: 'READY' }, idemKey()));
    expect((await t.call('kiosk.updateOrder', agent, { orderId: oid, status: 'DELIVERED' }, idemKey())).body.message).toMatch(/receipt number/);
    const done = await ok(t.call('kiosk.updateOrder', agent, { orderId: oid, status: 'DELIVERED', paymentReference: 'POS-9001' }, idemKey()));
    expect(done.order).toMatchObject({ status: 'DELIVERED', paymentMethod: 'PARTNER_POS', total: 100 });
    expect((await t.call('kiosk.order', other, { orderId: oid })).status).toBe(404);
    const moves = await ok(t.call('kiosk.stockMoves', agent, {}));
    expect((moves.moves as { reason: string }[]).map((m) => m.reason)).toContain('REPAIR');
    expect((moves.moves as { name: string }[]).some((m) => m.name === 'Service')).toBe(false);
  });

  it('a service or a diagnosis only: the "Service" item with the amount, no stock, cancelled and delivered without a movement', async () => {
    const service = ((await ok(t.call('kiosk.repairItems', agent, {}))).items as { stockItemId: string }[])[0]!.stockItemId;
    const job = async () => {
      const o = await ok(t.call('kiosk.createOrder', agent, { service: 'REPAIR', customerId: cid, device: 'Galaxy S22', complaint: 'Does not charge' }, idemKey()));
      const oid = (o.order as { orderId: string }).orderId;
      await ok(t.call('kiosk.diagnoseOrder', agent, { orderId: oid, diagnosis: 'Diagnosis only', lines: [{ stockItemId: service, amount: '30.50' }] }));
      await ok(t.call('kiosk.updateOrder', agent, { orderId: oid, status: 'IN_PROGRESS' }, idemKey()));
      return oid;
    };
    const one = await job();
    await ok(t.call('kiosk.updateOrder', agent, { orderId: one, status: 'READY' }, idemKey()));
    expect((await ok(t.call('kiosk.updateOrder', agent, { orderId: one, status: 'DELIVERED', paymentReference: 'POS-9002' }, idemKey()))).order).toMatchObject({ status: 'DELIVERED', total: 30.5 });
    await ok(t.call('kiosk.updateOrder', agent, { orderId: await job(), status: 'CANCELLED', note: 'customer left' }, idemKey()));
    expect((await t.deps.pool.query('select 1 from public.kiosk_stock_moves where stock_item_id = $1', [service])).rowCount).toBe(0);
    // It cannot be received, ordered or given a quantity, and the store and the stock report leave it out.
    expect((await t.call('stock.purchase', sm, { branchId: 'BR-0001', lines: [{ stockItemId: service, quantity: 1 }] })).body.message).toMatch(/is a service/);
    expect((await t.call('stock.savePurchaseOrder', sm, { branchId: 'BR-0001', supplier: 'Supplier', lines: [{ stockItemId: service, quantity: 1 }] })).body.message).toMatch(/is a service/);
    expect((await t.call('stock.saveItem', sm, { section: 'SERVICE', name: 'Cleaning', opening: [{ branchId: 'BR-0001', quantity: 2 }] })).body.message).toMatch(/is a service/);
    const more = await ok(t.call('stock.saveItem', sm, { section: 'SERVICE', name: 'Diagnosis', sellPrice: 30, lowStockLevel: 2 }));
    expect(((await ok(t.call('kiosk.repairItems', agent, {}))).items as { stockItemId: string; type: string }[]).find((i) => i.stockItemId === more.stockItemId)?.type).toBe('SERVICE');
    expect(((await ok(t.call('kiosk.stock', agent, {}))).sections as { sectionId: string }[]).some((x) => x.sectionId === 'SERVICE')).toBe(false);
    expect(((await ok(t.call('stock.report', sm, {}))).rows as { name: string }[]).some((r) => r.name === 'Service')).toBe(false);
  });

  it('screen protection needs a product of the list, and keeps an internal remark', async () => {
    const base = { service: 'SCREEN_PROTECTION', customerId: cid, device: 'iPhone 13', imei: '490154203237518' };
    expect((await t.call('kiosk.createOrder', agent, base, idemKey())).body.message).toMatch(/Choose the protection product/);
    const o = await ok(t.call('kiosk.createOrder', agent, { ...base, stockItemId: glass, remark: 'Second try' }, idemKey()));
    expect(o.order).toMatchObject({ remark: 'Second try' });
    await ok(t.call('kiosk.updateOrder', agent, { orderId: (o.order as { orderId: string }).orderId, status: 'CANCELLED', note: 'test' }, idemKey()));
  });

  it('history: the customer\'s mobile or the device\'s IMEI shows every trade-in, protection and repair, at every counter of the partner', async () => {
    const byPhone = await ok(t.call('kiosk.history', agent, { query: '5500 0799' }));
    const rows = byPhone.rows as { kind: string; ref: string; ownBranch: boolean; imei: string }[];
    expect(byPhone.by).toBe('phone');
    expect(rows.some((r) => r.kind === 'REPAIR')).toBe(true);
    expect(rows.some((r) => r.kind === 'SCREEN_PROTECTION')).toBe(true);
    const byImei = await ok(t.call('kiosk.history', agent, { query: '490154203237518' }));
    const ir = byImei.rows as { kind: string; imei: string }[];
    expect(ir.some((r) => r.kind === 'REPAIR') && ir.every((r) => r.imei === '490154203237518')).toBe(true);
    const elsewhere = await ok(t.call('kiosk.history', other, { query: '+974 5500 0799' }));
    expect((elsewhere.rows as { ownBranch: boolean }[]).every((r) => !r.ownBranch)).toBe(true);
    expect((await t.call('kiosk.history', agent, { query: 'ab' })).body.message).toMatch(/mobile number/);
    expect((await ok(t.call('kiosk.history', agent, { query: '33334444' }))).rows).toEqual([]);
    expect((await t.call('kiosk.history', sm, { query: '55000799' })).status).toBe(403);
  });

  it('fast and slow sellers: units sold per product over a period, with filters and an Excel export', async () => {
    const r = await ok(t.call('stock.salesSpeed', sm, { days: 30 }));
    const items = r.items as { sku: string; sold: number; speed: string }[];
    expect(items.some((i) => i.sold > 0 && i.speed === 'FAST')).toBe(true);
    expect(items.find((i) => i.sku === 'NEW-XL-0001')).toMatchObject({ sold: 0, speed: 'NONE' });
    const none = await ok(t.call('stock.salesSpeed', sm, { days: 30, speed: 'NONE' }));
    expect((none.items as { speed: string }[]).every((i) => i.speed === 'NONE')).toBe(true);
    expect((await ok(t.call('stock.salesSpeed', sm, { days: 7, branchId: 'BR-0002', section: 'SPARE_PARTS', format: 'xlsx' }))).fileName).toMatch(/^fast-slow-sellers-/);
  });

  it('the received-devices section lists the trade-in devices received at the kiosk', async () => {
    const r = await ok(t.call('kiosk.stock', agent, { section: 'RECEIVED_DEVICES' }));
    expect(Array.isArray(r.devices)).toBe(true);
  });
});
