/** The sales report and the warehouse stock report (owner request 2026-12-29): what counts, who sees which branch, Excel. */
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HAS_DB } from '../helpers/db.js';
import { createTestApp, idemKey, type TestApp } from '../helpers/app.js';
import { actors, ok, toReadyForCollection, type Actors } from '../helpers/flow.js';

type Rows = Record<string, unknown>[];
describe.skipIf(!HAS_DB)('sales and stock reports', () => {
  let t: TestApp; let a: Actors; let mall = ''; let souq = ''; let manager = ''; let stockMgr = ''; let glass = ''; let staffId = ''; let staff2 = '';
  const DEC = { period: 'custom', from: '2026-12-01', to: '2026-12-31' };
  const mk = async (role: string, phone: string, branchId?: string) => String((await ok(t.call('admin.updateStaff', a.sa,
    { mode: 'CREATE', phone, fullName: `Staff ${phone}`, role, branchId, username: `r${phone}` }, idemKey()))).userId);
  const sale = async (o: { id: string; branch: string; staff: string; service?: string; status?: string; paid?: string | null; total: number; lines: [string, number, number, string | null][] }) => {
    const cus = (await t.deps.pool.query('select id, full_name, phone from public.customers limit 1')).rows[0];
    const done = ['COMPLETED', 'DELIVERED'].includes(o.status ?? 'COMPLETED');
    await t.deps.pool.query(`insert into public.kiosk_orders (id, service, vendor_id, branch_id, customer_id, customer_name, customer_phone, created_by_staff, device, imei, status, total, payment_method, payment_reference, paid_at)
      values ($1,$2,'VND-001',$3,$4,$5,$6,$7,'iPhone 13','490154203237518',$8,$9,$10,$11,$12)`,
    [o.id, o.service ?? 'SCREEN_PROTECTION', o.branch, cus.id, cus.full_name, cus.phone, o.staff, o.status ?? 'COMPLETED', o.total, done ? 'PARTNER_POS' : null, done ? `POS-${o.id}` : null, o.paid ?? null]);
    for (const [n, l] of o.lines.entries()) await t.deps.pool.query(`insert into public.kiosk_order_lines (order_id, line_no, kind, name, quantity, unit_price, line_total, stock_item_id) values ($1,$2,'ITEM',$3,$4,$5,$6,$7)`,
      [o.id, n + 1, l[0], l[1], l[2] / l[1], l[2], l[3]]);
  };
  const xlsx = async (r: Record<string, unknown>) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(String(r.base64), 'base64') as unknown as ArrayBuffer); const out: string[][] = []; wb.worksheets[0]!.eachRow((x) => { out.push((x.values as unknown[]).slice(1).map((v) => String(v ?? ''))); }); return out; };

  beforeAll(async () => {
    t = await createTestApp(); a = await actors(t);
    staffId = await mk('KIOSK_AGENT', '55002001', 'BR-0001'); mall = await t.tokenFor(staffId);
    staff2 = await mk('KIOSK_AGENT', '55002002', 'BR-0002'); souq = await t.tokenFor(staff2);
    manager = await t.tokenFor(await mk('STORE_MANAGER', '55002003')); stockMgr = await t.tokenFor(await mk('STOCK_MANAGER', '55002004'));
    for (const branchId of ['BR-0001', 'BR-0002']) await ok(t.call('stock.saveStore', a.sa, { branchId, name: `Store ${branchId}` }));
    const item = async (name: string, sku: string, low: number, q1: number, q2: number, extra = {}) => String((await ok(t.call('stock.saveItem', a.sa, { section: 'PROTECTION', name, sku, sellPrice: 100, unitCost: 30, lowStockLevel: low,
      opening: [{ branchId: 'BR-0001', quantity: q1 }, { branchId: 'BR-0002', quantity: q2 }], ...extra }))).stockItemId);
    glass = await item('Glass', 'G-1', 2, 10, 1); await item('Film', 'F-1', 0, 0, 0); await item('Lens', 'L-1', 3, 0, 5, { unitCost: undefined });
    await sale({ id: 'KSO-90001', branch: 'BR-0001', staff: staffId, paid: '2026-12-05T09:00:00Z', total: 200, lines: [['Glass', 2, 200, glass]] });
    // 22:30 UTC on 30 November is 01:30 on 1 December in Qatar.
    await sale({ id: 'KSO-90002', branch: 'BR-0001', staff: staffId, paid: '2026-11-30T22:30:00Z', total: 100, lines: [['Glass', 1, 100, glass]] });
    // 21:30 UTC on 31 December is already January in Qatar.
    await sale({ id: 'KSO-90003', branch: 'BR-0001', staff: staffId, paid: '2026-12-31T21:30:00Z', total: 999, lines: [['Glass', 1, 999, glass]] });
    // A repair whose price was changed at the hand-over: 350 in lines, 330.50 paid.
    await sale({ id: 'KSO-90004', branch: 'BR-0002', staff: staff2, service: 'REPAIR', status: 'DELIVERED', paid: '2026-12-05T10:00:00Z', total: 330.5, lines: [['Screen', 1, 250, null], ['Labour', 1, 100, null]] });
    await sale({ id: 'KSO-90005', branch: 'BR-0001', staff: staffId, status: 'CANCELLED', paid: '2026-12-05T10:00:00Z', total: 500, lines: [['Glass', 5, 500, glass]] });
    await sale({ id: 'KSO-90006', branch: 'BR-0001', staff: staffId, status: 'AWAITING_PAYMENT', total: 70, lines: [['Glass', 1, 70, glass]] });
  });
  afterAll(async () => { await t?.close(); });

  it('counts paid sales by their Qatar payment date; cancelled and unpaid ones are not sales', async () => {
    const r = await ok(t.call('sales.report', a.sa, DEC));
    expect((r.rows as Rows).map((x) => x.id)).toEqual(['KSO-90004', 'KSO-90001', 'KSO-90002']);
    expect(r.summary).toEqual({ sales: 3, total: 630.5, protection: 2, protectionTotal: 300, repairs: 1, repairTotal: 330.5, waiting: 1, waitingTotal: 70 });
    expect((r.totals as { total: number }).total).toBe(630.5);
  });

  it('every way of showing the sales adds up to the same total', async () => {
    for (const view of ['LIST', 'DAY', 'ITEM', 'STAFF', 'BRANCH']) expect((await ok(t.call('sales.report', a.sa, { ...DEC, view }))).totals, view).toMatchObject({ total: 630.5 });
    const items = (await ok(t.call('sales.report', a.sa, { ...DEC, view: 'ITEM' }))).rows as Rows;
    expect(items.find((x) => x.name === 'Glass')).toMatchObject({ sku: 'G-1', quantity: 3, total: 300 });
    expect(items.find((x) => x.name === 'Price changed at collection')).toMatchObject({ total: -19.5 });
    expect(((await ok(t.call('sales.report', a.sa, { ...DEC, view: 'DAY' }))).rows as Rows).map((x) => [x.day, x.count])).toEqual([['2026-12-05', 2], ['2026-12-01', 1]]);
  });

  it('counter staff see their own branch only, on the screen and in Excel, whatever they ask for', async () => {
    for (const branchId of [undefined, 'BR-0002', 'BR-0001']) {
      const r = await ok(t.call('sales.report', mall, { ...DEC, branchId }));
      expect((r.rows as Rows).map((x) => x.id)).toEqual(['KSO-90001', 'KSO-90002']);
      expect(r).toMatchObject({ summary: { total: 300, waiting: 1 }, branches: [] });
      expect(JSON.stringify(await xlsx(await ok(t.call('sales.export', mall, { ...DEC, branchId }))))).not.toContain('KSO-90004');
    }
    expect((await ok(t.call('sales.report', souq, DEC))).summary).toMatchObject({ total: 330.5, waiting: 0 });
    const s = await ok(t.call('stock.report', mall, { branchId: 'BR-0002' }));
    expect(s.stores).toEqual([]); expect((s.rows as Rows).find((x) => x.sku === 'G-1')).toMatchObject({ quantity: 10 });
    // Nor the cost, on the screen or in the file.
    expect(JSON.stringify(s)).not.toMatch(/cost/i);
    expect(JSON.stringify(await xlsx(await ok(t.call('stock.reportExport', mall, { branchId: 'BR-0002' }))))).not.toMatch(/cost|BR-0002/i);
  });

  it('a store manager and the stock manager choose any branch; partners, technicians and customers have neither report', async () => {
    for (const who of [manager, stockMgr]) {
      expect((await ok(t.call('sales.report', who, DEC))).summary).toMatchObject({ total: 630.5 });
      expect((await ok(t.call('sales.report', who, { ...DEC, branchId: 'BR-0002' }))).summary).toMatchObject({ total: 330.5 });
    }
    const tech = await t.tokenFor('USR-00003');
    for (const x of ['sales.report', 'sales.export', 'stock.report', 'stock.reportExport']) for (const who of [a.partnerAdmin, a.customer, tech]) expect((await t.call(x, who, DEC)).status, x).toBe(403);
  });

  it('the warehouse stock report: a column per store, status and value, and the filters', async () => {
    const r = await ok(t.call('stock.report', a.sa, { section: 'PROTECTION' }));
    const by = (sku: string) => (r.rows as Rows).find((x) => x.sku === sku);
    expect(by('G-1')).toMatchObject({ 'st_BR-0001': 10, 'st_BR-0002': 1, quantity: 11, status: 'Low', costValue: 330, sellValue: 1100 });
    expect(by('F-1')).toMatchObject({ quantity: 0, status: 'Out of stock' }); expect(by('L-1')).toMatchObject({ quantity: 5, status: 'Low', cost: null, costValue: null });
    expect(r.summary).toEqual({ items: 3, units: 16, low: 2, out: 1, sellValue: 1600, costValue: 330 });
    const skus = async (status: string, branchId?: string) => ((await ok(t.call('stock.report', a.sa, { section: 'PROTECTION', status, branchId }))).rows as Rows).map((x) => x.sku).sort();
    expect(await skus('IN')).toEqual(['G-1', 'L-1']); expect(await skus('OUT')).toEqual(['F-1']); expect(await skus('LOW')).toEqual(['G-1', 'L-1']);
    expect(await skus('LOW', 'BR-0001')).toEqual(['L-1']); expect(await skus('IN', 'BR-0001')).toEqual(['G-1']);
    expect((await ok(t.call('stock.report', a.sa, { section: 'RECEIVED_DEVICES' }))).summary).toMatchObject({ devices: expect.any(Number) });
  });

  it('the Excel files hold the same rows and totals, and each download is audited', async () => {
    const s = await ok(t.call('sales.export', a.sa, { ...DEC, format: 'xlsx' })); expect(s.fileName).toMatch(/^sales-report-\d{8}\.xlsx$/);
    const rows = await xlsx(s); expect(rows.some((x) => x[0] === 'KSO-90001')).toBe(true); expect(rows.at(-1)![0]).toBe('Total'); expect(rows.at(-1)).toContain('630.5');
    const w = await xlsx(await ok(t.call('stock.reportExport', stockMgr, { section: 'PROTECTION' })));
    expect(w.find((x) => x[0] === 'G-1')!.slice(4, 7)).toEqual(['10', '1', '11']);
    expect((await t.deps.pool.query(`select count(*)::int as n from public.audit_logs where object_id in ('sales-report','warehouse-stock')`)).rows[0].n).toBeGreaterThanOrEqual(2);
  });

  it('refuses dates the wrong way round and unknown choices', async () => {
    expect((await t.call('sales.report', a.sa, { period: 'custom', from: '2026-12-31', to: '2026-12-01' })).body.message).toMatch(/first date/);
    expect((await t.call('sales.report', a.sa, { ...DEC, branchId: 'BR-9999' })).body.message).toMatch(/branch/);
    expect((await t.call('sales.report', a.sa, { ...DEC, view: 'NOPE' })).status).toBeGreaterThanOrEqual(400);
  });

  it('a supervisor sees every branch with costs, transfers and counts, and nothing more', async () => {
    const id = await mk('SUPERVISOR', '55002009'); const sup = await t.tokenFor(id);
    expect((await t.deps.pool.query('select role, vendor_id, branch_id from public.app_users where id = $1', [id])).rows[0]).toEqual({ role: 'SUPERVISOR', vendor_id: null, branch_id: null });
    const all = await ok(t.call('sales.report', sup, DEC));
    expect((all.rows as Rows).map((x) => x.id)).toEqual((await ok(t.call('sales.report', a.sa, DEC)).then((r) => r.rows as Rows)).map((x) => x.id));
    expect(((await ok(t.call('sales.report', sup, { ...DEC, branchId: 'BR-0002' }))).rows as Rows).map((x) => x.id)).toEqual(['KSO-90004']);
    const stock = await ok(t.call('stock.report', sup, {}));
    expect((stock.columns as { key: string }[]).some((c) => c.key === 'costValue')).toBe(true);
    for (const x of ['sales.export', 'stock.reportExport']) expect(String((await ok(t.call(x, sup, DEC))).base64).length).toBeGreaterThan(100);
    for (const x of ['stock.dashboard', 'stock.salesSpeed', 'stock.stores', 'stock.sections', 'stock.items', 'stock.moves']) await ok(t.call(x, sup, {}));
    const lines = [{ stockItemId: glass, quantity: 1 }];
    await ok(t.call('stock.transfer', sup, { fromBranchId: 'BR-0001', toBranchId: 'BR-0002', lines }, idemKey()));
    await ok(t.call('stock.transfer', sup, { fromBranchId: 'BR-0002', toBranchId: 'BR-0001', lines }, idemKey()));
    const now = (await ok(t.call('stock.store', sup, { branchId: 'BR-0001', section: 'PROTECTION' }))).items as { stockItemId: string; quantity: number }[];
    expect((await ok(t.call('stock.count', sup, { branchId: 'BR-0001', section: 'PROTECTION', counts: now.map((i) => ({ stockItemId: i.stockItemId, counted: i.quantity })), apply: true }))).applied).toBe(true);
    // Everything else is refused.
    const no: [string, Record<string, unknown>][] = [['stock.purchase', { branchId: 'BR-0001', lines }], ['stock.saveItem', { stockItemId: glass, sellPrice: 1 }], ['stock.bulkItems', { rows: [] }], ['stock.saveStore', { branchId: 'BR-0001', name: 'x y' }],
      ['stock.saveSection', { name: 'New' }], ['stock.savePurchaseOrder', { branchId: 'BR-0001', supplier: 'S1', lines }], ['stock.purchaseOrders', {}], ['stock.handovers', { branchId: 'BR-0001' }], ['stock.handover', { branchId: 'BR-0001', tradeInIds: ['x'], storekeeper: 'Someone' }],
      ['admin.staff', {}], ['admin.updateStaff', { mode: 'CREATE', phone: '55002010', fullName: 'Some One', role: 'KIOSK_AGENT', branchId: 'BR-0001', username: 'some.one' }], ['kiosk.orders', {}], ['kiosk.chooseBranch', { branchId: 'BR-0001' }], ['admin.dashboard', {}], ['orders.list', {}]];
    for (const [x, p] of no) expect([403, 404], x).toContain((await t.call(x, sup, p, idemKey())).status);
    // Managers of counter staff cannot create one; a Qatar Mobile admin can.
    for (const who of [manager, stockMgr]) expect((await t.call('admin.updateStaff', who, { mode: 'CREATE', phone: '55002011', fullName: 'Not Allowed', role: 'SUPERVISOR', username: 'not.allowed' }, idemKey())).body.ok).toBe(false);
    const qm = await t.tokenFor(await mk('QM_ADMIN', '55002012'));
    await ok(t.call('admin.updateStaff', qm, { mode: 'CREATE', phone: '55002013', fullName: 'Second Supervisor', role: 'SUPERVISOR', username: 'sup.two' }, idemKey()));
  });

  it('sales analysis: sales - item cost - Carrefour commission = GP, by partner, kind of sale and date', async () => {
    const q = t.deps.pool; const NOV = { period: 'custom', from: '2026-11-01', to: '2026-11-15' };
    await q.query(`insert into public.partner_sales_commissions (vendor_id, sale_group, rate, effective_from) values
      ('VND-001','PROTECTION',0.30,'2026-11-01'), ('VND-001','PARTS_SERVICE',0.10,'2026-11-01'), ('VND-001','PROTECTION',0.50,'2026-11-10')`);
    const part = String((await ok(t.call('stock.saveItem', a.sa, { section: 'SPARE_PARTS', name: 'Battery', sku: 'B-1', sellPrice: 90, unitCost: 40 }))).stockItemId);
    const noCost = String((await ok(t.call('stock.saveItem', a.sa, { section: 'PROTECTION', name: 'Costless', sku: 'C-1', sellPrice: 50 }))).stockItemId);
    const add = async (id: string, branch: string, service: string, paid: string, total: number, lines: [string, string, number, number, string | null, number | null][], status?: string) => {
      await sale({ id, branch, staff: branch === 'BR-0001' ? staffId : staff2, service, status: status ?? (service === 'REPAIR' ? 'DELIVERED' : 'COMPLETED'), paid, total, lines: [] });
      for (const [n, l] of lines.entries()) await q.query(`insert into public.kiosk_order_lines (order_id, line_no, kind, name, quantity, unit_price, line_total, stock_item_id, unit_cost) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [id, n + 1, l[0], l[1], l[2], l[3] / l[2], l[3], l[4], l[5]]);
    };
    // Protection: 200 - 2 x 25 (its cost that day, not today's 30) - 30 % = 90.
    await add('KSO-91001', 'BR-0001', 'SCREEN_PROTECTION', '2026-11-05T09:00:00Z', 200, [['ITEM', 'Glass', 2, 200, glass, 25]]);
    // Repair: service 150 and a battery 90 (cost 40, today's): commission 10 % of 240 = 24; GP 176.
    await add('KSO-91002', 'BR-0002', 'REPAIR', '2026-11-06T09:00:00Z', 240, [['ITEM', 'Service', 1, 150, 'KST-SERVICE', null], ['PART', 'Battery', 1, 90, part, null]]);
    // Settled 20 lower than its line: 80 is the sale. A new rate from the 10th: 50 %. No cost known: 40, and a warning.
    await add('KSO-91003', 'BR-0001', 'SCREEN_PROTECTION', '2026-11-12T09:00:00Z', 80, [['ITEM', 'Costless', 1, 100, noCost, null]]);
    await add('KSO-91004', 'BR-0001', 'SCREEN_PROTECTION', '2026-11-12T09:00:00Z', 500, [['ITEM', 'Glass', 1, 500, glass, 25]], 'CANCELLED');
    const r = await ok(t.call('sales.analysis', a.sa, NOV));
    expect(r.rows).toEqual([
      { category: 'Protection and packaging', quantity: 3, sales: 280, cost: 50, commission: 100, gp: 130, gpPct: 46.4, noCost: 1 },
      { category: 'Spare parts', quantity: 1, sales: 90, cost: 40, commission: 9, gp: 41, gpPct: 45.6, noCost: null },
      { category: 'Service', quantity: 1, sales: 150, cost: 0, commission: 15, gp: 135, gpPct: 90, noCost: null }]);
    expect(r.summary).toEqual({ sales: 520, cost: 90, commission: 124, gp: 306, gpPct: 58.8, orders: 3 });
    expect(r.totals).toEqual({ quantity: 5, sales: 520, cost: 90, commission: 124, gp: 306, gpPct: 58.8, noCost: 1 });
    expect(r.withoutCost).toEqual(['Costless']);
    // Every way of showing it adds up to the same, and to the sales report.
    for (const view of ['CATEGORY', 'ITEM', 'BRANCH', 'DAY', 'LIST']) expect((await ok(t.call('sales.analysis', a.sa, { ...NOV, view }))).totals, view).toEqual(r.totals);
    expect((await ok(t.call('sales.report', a.sa, NOV))).summary).toMatchObject({ total: 520 });
    expect((await ok(t.call('sales.analysis', a.sa, { ...NOV, branchId: 'BR-0002' }))).summary).toEqual({ sales: 240, cost: 40, commission: 24, gp: 176, gpPct: 73.3, orders: 1 });
    // A partner without rates (Qatar Mobile's own branch) pays no commission.
    await q.query(`update public.partner_sales_commissions set effective_from = '2027-01-01' where rate = 0.10`);
    expect((await ok(t.call('sales.analysis', a.sa, { ...NOV, branchId: 'BR-0002' }))).summary).toMatchObject({ commission: 0, gp: 200 });
    await q.query(`update public.partner_sales_commissions set effective_from = '2026-11-01' where rate = 0.10`);
    // Excel: the same figures, the GP % of the total, and the warning.
    const f = await xlsx(await ok(t.call('sales.analysisExport', a.sa, { ...NOV, format: 'xlsx' })));
    expect(f.at(-1)).toEqual(['Total', '5', '520', '90', '124', '306', '58.8', '1']);
    expect(JSON.stringify(f)).toMatch(/no cost entered for: Costless/);
    // Trade-ins stand beside the sales and never change the GP.
    expect(r.tradeIns).toMatchObject({ count: expect.any(Number), value: expect.any(Number), commission: expect.any(Number) });
    // Costs and profit are not for the counters, a store manager included.
    for (const x of ['sales.analysis', 'sales.analysisExport']) for (const who of [mall, souq, manager, a.partnerAdmin, a.customer]) expect((await t.call(x, who, NOV)).status, x).toBe(403);
    await ok(t.call('sales.analysis', stockMgr, NOV));
  });

  it('trade-ins: the value and the commission on the invoice, beside the GP and never in it', async () => {
    const now = { period: 'daily' }; const q = t.deps.pool;
    const before = await ok(t.call('sales.analysis', a.sa, now));
    await toReadyForCollection(t, a);
    const d = (await q.query(`select id, branch_id, final_customer_value::float8 as v, commission_value::float8 as c from public.trade_ins where status = 'READY_FOR_COLLECTION' order by created_at desc limit 1`)).rows[0];
    expect(d.v).toBeGreaterThan(0); expect(d.c).toBeGreaterThan(0);
    const after = await ok(t.call('sales.analysis', a.sa, now));
    const b = before.tradeIns as { count: number; value: number; commission: number };
    expect(after.tradeIns).toEqual({ count: b.count + 1, value: Math.round((b.value + d.v) * 100) / 100, commission: Math.round((b.commission + d.c) * 100) / 100 });
    expect(after.summary).toEqual(before.summary);
    const elsewhere = d.branch_id === 'BR-0001' ? 'BR-0002' : 'BR-0001';
    expect((await ok(t.call('sales.analysis', a.sa, { ...now, branchId: elsewhere }))).tradeIns).toMatchObject({ count: 0 });
    // One that the customer declined or cancelled is not counted; nor one at a partner without a commission.
    await q.query(`delete from public.partner_sales_commissions where vendor_id = 'VND-001'`);
    expect((await ok(t.call('sales.analysis', a.sa, now))).tradeIns).toEqual({ count: 0, value: 0, commission: 0 });
  });
});
