/** The sales report and the warehouse stock report (owner request 2026-12-29): what counts, who sees which branch, Excel. */
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HAS_DB } from '../helpers/db.js';
import { createTestApp, idemKey, type TestApp } from '../helpers/app.js';
import { actors, ok, type Actors } from '../helpers/flow.js';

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
});
