/** The goods receipt, GRPO (owner request 2026-12-28): serial numbers, the Excel sample, and reading it back. */
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HAS_DB } from '../helpers/db.js';
import { createTestApp, idemKey, type TestApp } from '../helpers/app.js';
import { actors, ok, type Actors } from '../helpers/flow.js';

describe.skipIf(!HAS_DB)('goods receipt', () => {
  let t: TestApp; let a: Actors; let part = '';
  const level = async (id: string) => (await t.deps.pool.query(`select quantity from public.kiosk_stock_levels where branch_id = 'BR-0001' and stock_item_id = $1`, [id])).rows[0]?.quantity ?? 0;
  const receive = (lines: unknown[], extra = {}) => t.call('stock.purchase', a.sa, { branchId: 'BR-0001', lines, ...extra }, idemKey());
  const sheet = async (rows: unknown[][], heads = ['Part no.', 'Description', 'Serial no. (optional)', 'Qty', 'Unit cost (optional)', 'Selling price (new items)']) => {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('x'); ws.addRow(heads); for (const r of rows) ws.addRow(r);
    return Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
  };
  const read = async (rows: unknown[][], heads?: string[]) => t.call('stock.readReceipt', a.sa, { file: await sheet(rows, heads) });
  beforeAll(async () => {
    t = await createTestApp(); a = await actors(t);
    await ok(t.call('stock.saveStore', a.sa, { branchId: 'BR-0001' }));
    part = String((await ok(t.call('stock.saveItem', a.sa, { section: 'SPARE_PARTS', name: 'Screen A', sku: '00123', sellPrice: 100, unitCost: 40 }))).stockItemId);
  });
  afterAll(async () => { await t?.close(); });

  it('counts the quantity from the serial numbers, adds rows of one part together, and keeps the serials', async () => {
    const r = await ok(receive([{ stockItemId: part, serials: 'S1 S2, S3', quantity: 99 }, { sku: '00123', serials: 'S4' }, { sku: '00123', quantity: 2 }], { supplier: 'Sup', reference: 'INV-9' }));
    expect(await level(part)).toBe(6);
    const p = (await t.deps.pool.query('select lines from public.kiosk_purchases where id = $1', [r.purchaseId])).rows[0];
    expect(p.lines).toMatchObject([{ quantity: 4, serials: ['S1', 'S2', 'S3', 'S4'] }, { quantity: 2 }]);
    const mv = await ok(t.call('stock.moves', a.sa, { stockItemId: part }));
    expect(JSON.stringify(mv.moves)).toContain('S/N S1, S2, S3, S4');
  });

  it('refuses a serial number twice on a receipt or already received, and moves nothing', async () => {
    const before = await level(part);
    expect((await receive([{ stockItemId: part, serials: 'N1 n1' }])).body.message).toMatch(/on this receipt twice/);
    expect((await receive([{ stockItemId: part, serials: 'N1' }, { stockItemId: part, serials: 's2' }])).body.message).toMatch(/S2 was already received/);
    expect((await receive([{ sku: 'BRAND-NEW', name: 'New one', sellPrice: 5, quantity: 1 }, { stockItemId: part, quantity: 0 }])).body.message).toMatch(/Line 2/);
    expect(await level(part)).toBe(before);
    expect((await t.deps.pool.query(`select 1 from public.kiosk_stock_items where sku = 'BRAND-NEW'`)).rowCount).toBe(0);
  });

  it('the Excel sample has an empty sheet to fill, an example and the item list; filled in, it reads back', async () => {
    const s = await ok(t.call('stock.receiptTemplate', a.sa));
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(String(s.base64), 'base64') as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Goods receipt', 'Example', 'Item list']);
    expect(wb.worksheets[0]!.actualRowCount).toBe(1);
    expect(wb.worksheets[2]!.getColumn(1).values).toContain('00123');
    // Uploaded as it is: nothing to receive (the example is never read).
    expect((await t.call('stock.readReceipt', a.sa, { file: s.base64 })).body.message).toMatch(/no parts/);
    const before = await level(part);
    wb.worksheets[0]!.addRow(['00123', '', 'E1', '']); wb.worksheets[0]!.addRow(['00123', '', 'E2 E3', '']); wb.worksheets[0]!.addRow(['00123', 'anything', '', 4, 41]);
    wb.worksheets[0]!.addRow(['P-NEW', 'New part', '', 2, 10, 30]);
    const r = await ok(t.call('stock.readReceipt', a.sa, { file: Buffer.from(await wb.xlsx.writeBuffer()).toString('base64') }));
    expect(r).toMatchObject({ rows: 4, newItems: 1, lines: [
      { stockItemId: part, name: 'Screen A', serials: 'E1 E2 E3', quantity: 3 }, { stockItemId: part, quantity: 4, unitCost: '41' }, { stockItemId: '', sku: 'P-NEW', name: 'New part', quantity: 2, sellPrice: '30' }] });
    expect(await level(part)).toBe(before);
    await ok(receive(r.lines as unknown[], { section: 'SPARE_PARTS', brandId: 'BRD-001' }));
    expect(await level(part)).toBe(before + 7);
    expect((await t.deps.pool.query(`select brand_id, sell_price::text as p from public.kiosk_stock_items where sku = 'P-NEW'`)).rows[0]).toEqual({ brand_id: 'BRD-001', p: '30.00' });
  });

  it('a file with mistakes is refused as a whole, naming each part', async () => {
    const m = String((await read([['00123', '', '', 'two'], ['UNKNOWN-1', '', '', 1], ['', 'No part', '', 1], ['00123', '', 'Z1 Z1', '']])).body.message);
    for (const x of [/Nothing was loaded/, /00123: the quantity "two"/, /UNKNOWN-1: not in the item list/, /No part: the part no. is missing/, /Z1 is there twice/]) expect(m).toMatch(x);
    expect((await read([['a', 'b']], ['Colour', 'Size'])).body.message).toMatch(/headings/);
    expect((await t.call('stock.readReceipt', a.sa, { file: Buffer.from('Part no,Qty\n00123,3\n').toString('base64') })).body.lines).toMatchObject([{ stockItemId: part, quantity: 3 }]);
  });

  it('only the stock manager and the owner', async () => {
    for (const x of ['stock.receiptTemplate', 'stock.readReceipt']) expect((await t.call(x, a.partnerAdmin, { file: 'x' })).status).toBe(403);
  });
});
