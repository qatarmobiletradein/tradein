/**
 * Stock products in Excel, and the sales-speed report (owner requests 2026-12-20).
 *
 *  - stock.exportItems: every product (barcode, name, section, prices, stock per store) as .xlsx or .csv.
 *  - stock.importItems: the same sheet back (or any sheet with those headings): a barcode that exists is updated,
 *    a new barcode is added. A "Quantity" column adds stock into the chosen store; the exported "Stock" columns are ignored.
 *  - stock.salesSpeed: units sold per product over a period, each product marked Fast, Normal, Slow or No sales.
 */
import ExcelJS from 'exceljs';
import { CURRENCY } from '../../../../packages/domain/src/constants.js';
import { fail } from '../../../../packages/shared/src/errors.js';
import { trim } from '../../../../packages/shared/src/text.js';
import { businessDate } from '../../../../packages/shared/src/time.js';
import type { Ctx } from '../context.js';
import { bulkStockItems, stockItems } from './kiosk-services.js';
import { toCsvText, toXlsx, type Column, type TableData } from './orders.js';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

async function fileOf(d: TableData, format: string | undefined, base: string) {
  const fmt = trim(format).toLowerCase() === 'csv' ? 'csv' : 'xlsx';
  const body = fmt === 'csv' ? Buffer.from(toCsvText(d), 'utf8') : await toXlsx(d);
  return { ok: true, fileName: `${base}-${businessDate(new Date()).replace(/-/g, '')}.${fmt}`, rows: d.rows.length,
    mimeType: fmt === 'csv' ? 'text/csv;charset=utf-8' : XLSX_MIME, base64: body.toString('base64') };
}

async function storesOf(ctx: Ctx) {
  return (await ctx.db.query<{ id: string; name: string }>(
    `select b.id, coalesce(st.name, b.name) as name from public.kiosk_stores st join public.branches b on b.id = st.branch_id order by 2`)).rows;
}

/** stock.exportItems */
export async function exportItems(ctx: Ctx, p: { section?: string; format?: string }) {
  const res = await stockItems(ctx, { section: p.section });
  const stores = await storesOf(ctx);
  const columns: Column[] = [
    { key: 'sku', label: 'Barcode' }, { key: 'name', label: 'Name' }, { key: 'section', label: 'Section' }, { key: 'category', label: 'Category' },
    { key: 'brand', label: 'Brand' }, { key: 'model', label: 'Model' },
    { key: 'unitCost', label: `Unit cost (${CURRENCY})`, type: 'money' }, { key: 'sellPrice', label: `Selling price (${CURRENCY})`, type: 'money' },
    { key: 'replacementPrice', label: `Replacement price (${CURRENCY})`, type: 'money' },
    { key: 'lowStockLevel', label: 'Low stock level', type: 'number' }, { key: 'active', label: 'Active' },
    ...stores.map((s) => ({ key: `st_${s.id}`, label: `Stock: ${s.name}`, type: 'number' as const, total: true })),
    { key: 'quantity', label: 'Stock: total', type: 'number', total: true },
  ];
  const rows = res.items.map((i) => {
    const r: Record<string, unknown> = { sku: i.sku, name: i.name, section: i.sectionLabel, category: i.category, brand: i.brand, model: i.model,
      unitCost: i.unitCost, sellPrice: i.sellPrice, replacementPrice: i.replacementPrice, lowStockLevel: i.lowStockLevel, active: i.active ? 'Yes' : 'No', quantity: i.quantity };
    for (const s of stores) r[`st_${s.id}`] = i.levels[s.id] ?? 0;
    return r;
  });
  const totals: Record<string, number> = {};
  for (const c of columns) if (c.total) totals[c.key] = rows.reduce((a, r) => a + Number(r[c.key] ?? 0), 0);
  return fileOf({ title: 'Products', subtitle: `${rows.length} product(s)`, filters: [{ label: 'Section', value: trim(p.section) || 'All sections' }],
    columns, rows, totals }, p.format, 'products');
}

const HEAD: Record<string, string> = {
  barcode: 'sku', sku: 'sku', 'barcode / sku': 'sku', name: 'name', 'product name': 'name', section: 'section', category: 'category', brand: 'brand',
  model: 'model', 'unit cost': 'unitCost', cost: 'unitCost', 'selling price': 'sellPrice', price: 'sellPrice', 'sell price': 'sellPrice',
  'replacement price': 'replacementPrice', 'low stock level': 'lowStockLevel', active: 'active', quantity: 'quantity', qty: 'quantity',
};
function headKey(h: string) { return HEAD[h.toLowerCase().replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim()]; }

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    const o = v as { text?: string; result?: unknown; richText?: { text: string }[] };
    if (o.richText) return o.richText.map((t) => t.text).join('');
    if (o.result !== undefined) return String(o.result);
    if (o.text !== undefined) return String(o.text);
    if (v instanceof Date) return v.toISOString().slice(0, 10);
  }
  return String(v);
}

function parseCsv(text: string): string[][] {
  const out: string[][] = []; let row: string[] = []; let cur = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; continue; }
    if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; } else if (c === '\n') { row.push(cur); out.push(row); row = []; cur = ''; } else if (c !== '\r') cur += c;
  }
  if (cur || row.length) { row.push(cur); out.push(row); }
  return out;
}

/** stock.importItems: an Excel (.xlsx) or CSV sheet of products. */
export async function importItems(ctx: Ctx, p: { file?: string; fileName?: string; section?: string; branchId?: string }) {
  const buf = Buffer.from(trim(p.file), 'base64');
  if (!buf.length) throw fail('Choose the Excel file.');
  if (buf.length > 2 * 1024 * 1024) throw fail('That file is larger than 2 MB.');
  let grid: string[][];
  if (buf.subarray(0, 2).toString('latin1') === 'PK') {
    const wb = new ExcelJS.Workbook();
    try { await wb.xlsx.load(buf as unknown as ArrayBuffer); } catch { throw fail('That file could not be read. Save it as an Excel workbook (.xlsx).'); }
    const ws = wb.worksheets[0];
    if (!ws) throw fail('The workbook has no sheet.');
    grid = [];
    ws.eachRow({ includeEmpty: false }, (r) => { const a: string[] = []; r.eachCell({ includeEmpty: true }, (c, n) => { a[n - 1] = cellText(c.value).trim(); }); grid.push(Array.from(a, (x) => x ?? '')); });
  } else grid = parseCsv(buf.toString('utf8').replace(/^\uFEFF/, ''));
  // The heading row is the first row that has a Name column (an exported file has a title block above it).
  const hi = grid.findIndex((r) => r.some((h) => headKey(h ?? '') === 'name'));
  if (hi < 0) throw fail('No "Name" heading found. Use the exported file or a sheet with the headings Barcode, Name, Selling price…');
  const keys = grid[hi]!.map((h) => headKey(h ?? ''));
  const sections = (await ctx.db.query<{ id: string; name: string }>('select id, name from public.kiosk_stock_sections')).rows;
  const secOf = (v: string) => { const t = v.trim().toLowerCase(); if (!t) return ''; const s = sections.find((x) => x.id.toLowerCase() === t || x.name.toLowerCase() === t); if (!s) throw fail(`Unknown section "${v}".`); return s.id; };
  const rows: Record<string, unknown>[] = [];
  for (const [n, r] of grid.slice(hi + 1).entries()) {
    const o: Record<string, string> = {};
    keys.forEach((k, i) => { if (k) o[k] = (r[i] ?? '').trim(); });
    if (!o.name && !o.sku) continue;
    if (/^total$/i.test(o.sku ?? '') || /^total$/i.test(o.name ?? '')) continue;
    try {
      rows.push({ sku: o.sku || undefined, name: o.name || undefined, section: o.section ? secOf(o.section) : undefined, category: o.category || undefined,
        brand: o.brand || undefined, model: o.model || undefined, unitCost: o.unitCost || undefined, sellPrice: o.sellPrice || undefined, replacementPrice: o.replacementPrice === undefined ? undefined : o.replacementPrice,
        lowStockLevel: o.lowStockLevel || undefined, active: o.active ? !/^(no|false|0|inactive)$/i.test(o.active) : undefined, quantity: o.quantity || undefined });
    } catch (e) { throw fail(`Row ${hi + n + 2}: ${(e as Error).message}`); }
  }
  if (!rows.length) throw fail('No product rows under the headings.');
  return bulkStockItems(ctx, { section: trim(p.section) || 'SPARE_PARTS', branchId: p.branchId, rows: rows as never });
}

export type Speed = 'FAST' | 'NORMAL' | 'SLOW' | 'NONE';
export const SPEED_LABEL: Record<Speed, string> = { FAST: 'Fast', NORMAL: 'Normal', SLOW: 'Slow', NONE: 'No sales' };

/**
 * stock.salesSpeed: units sold (sales and repairs, less cancellations) per product in the last N days.
 * Products with sales are ranked by units: the top third are Fast, the bottom third Slow, the rest Normal.
 */
export async function salesSpeed(ctx: Ctx, p: { days?: unknown; branchId?: string; section?: string; speed?: string; format?: string }) {
  const days = [7, 14, 30, 60, 90, 180, 365].includes(Number(p.days)) ? Number(p.days) : 30;
  const branch = trim(p.branchId) || null;
  const section = trim(p.section) || null;
  const rows = (await ctx.db.query<{ id: string; sku: string | null; name: string; section: string; section_name: string | null; sell_price: string;
    sold: number; last_sale: Date | null; stock: number }>(
    `select s.id, s.sku, s.name, s.section, sec.name as section_name, s.sell_price,
            coalesce((select sum(case when m.reason in ('SALE','REPAIR') then -m.change when m.reason = 'CANCELLED' then -m.change else 0 end)
                        from public.kiosk_stock_moves m where m.stock_item_id = s.id and m.reason in ('SALE','REPAIR','CANCELLED')
                         and m.created_at >= now() - make_interval(days => $1) and ($2::text is null or m.branch_id = $2)), 0)::int as sold,
            (select max(m.created_at) from public.kiosk_stock_moves m where m.stock_item_id = s.id and m.reason in ('SALE','REPAIR') and ($2::text is null or m.branch_id = $2)) as last_sale,
            coalesce((select sum(l.quantity) from public.kiosk_stock_levels l where l.stock_item_id = s.id and ($2::text is null or l.branch_id = $2)), 0)::int as stock
       from public.kiosk_stock_items s left join public.kiosk_stock_sections sec on sec.id = s.section
      where s.active and s.section <> 'RECEIVED_DEVICES' and ($3::text is null or s.section = $3)`, [days, branch, section])).rows;
  const sold = rows.filter((r) => r.sold > 0).sort((a, b) => b.sold - a.sold);
  const third = Math.max(1, Math.ceil(sold.length / 3));
  const speedOf = new Map<string, Speed>();
  sold.forEach((r, i) => {
    const s: Speed = sold.length < 3 ? (i === 0 ? 'FAST' : 'NORMAL') : i < third ? 'FAST' : i >= sold.length - third ? 'SLOW' : 'NORMAL';
    speedOf.set(r.id, s);
  });
  // Products tied on units share the better mark.
  for (let i = 1; i < sold.length; i++) if (sold[i]!.sold === sold[i - 1]!.sold) speedOf.set(sold[i]!.id, speedOf.get(sold[i - 1]!.id)!);
  const order: Speed[] = ['FAST', 'NORMAL', 'SLOW', 'NONE'];
  let items = rows.map((r) => {
    const speed = speedOf.get(r.id) ?? 'NONE';
    const perWeek = Math.round((r.sold / days) * 7 * 10) / 10;
    const perDay = r.sold / days;
    return { stockItemId: r.id, sku: r.sku ?? '', name: r.name, section: r.section, sectionLabel: r.section_name ?? r.section,
      sellPrice: Number(r.sell_price), sold: r.sold, perWeek, stock: r.stock, daysOfStock: perDay > 0 ? Math.round(r.stock / perDay) : null,
      lastSale: r.last_sale ? businessDate(r.last_sale) : '', speed, speedLabel: SPEED_LABEL[speed] };
  }).sort((a, b) => order.indexOf(a.speed) - order.indexOf(b.speed) || b.sold - a.sold || a.name.localeCompare(b.name));
  const counts = Object.fromEntries(order.map((s) => [s, items.filter((i) => i.speed === s).length])) as Record<Speed, number>;
  const want = trim(p.speed).toUpperCase();
  if (order.includes(want as Speed)) items = items.filter((i) => i.speed === want);
  if (p.format) {
    const columns: Column[] = [
      { key: 'speedLabel', label: 'Speed' }, { key: 'sku', label: 'Barcode' }, { key: 'name', label: 'Name' }, { key: 'sectionLabel', label: 'Section' },
      { key: 'sold', label: `Sold (last ${days} days)`, type: 'number', total: true }, { key: 'perWeek', label: 'Per week', type: 'number' },
      { key: 'stock', label: 'In stock', type: 'number', total: true }, { key: 'daysOfStock', label: 'Days of stock left', type: 'number' },
      { key: 'lastSale', label: 'Last sale' }, { key: 'sellPrice', label: `Selling price (${CURRENCY})`, type: 'money' },
    ];
    const totals = { sold: items.reduce((a, i) => a + i.sold, 0), stock: items.reduce((a, i) => a + i.stock, 0) };
    const store = branch ? (await storesOf(ctx)).find((s) => s.id === branch)?.name ?? branch : 'All stores';
    return fileOf({ title: 'Fast and slow sellers', subtitle: `Last ${days} days`, columns, rows: items as unknown as Record<string, unknown>[], totals,
      filters: [{ label: 'Store', value: store }, { label: 'Section', value: section ?? 'All sections' }, { label: 'Speed', value: want ? SPEED_LABEL[want as Speed] ?? 'All' : 'All' }] },
    p.format, 'fast-slow-sellers');
  }
  return { ok: true, days, counts, items, currency: CURRENCY };
}
