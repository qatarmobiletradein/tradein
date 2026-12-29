/**
 * Sales report and warehouse stock report (owner request 2026-12-29), on the screen and as Excel.
 *
 *  - sales.report / sales.export: the counter sales (screen protection and repairs) of a period. A sale counts on the day it was
 *    paid (Qatar date) and only while it stands: one that was cancelled afterwards, or is still waiting for payment, is not a sale.
 *    Trade-ins are bought, not sold; they stay in "Reports & exports".
 *  - stock.report / stock.reportExport: what is in the stores now, by item, or the trade-in devices waiting there.
 *
 * WHO SEES WHAT: counter staff get their own branch whatever they ask for, and never the cost. The others may choose a branch.
 */
import { CURRENCY, COUNTER_ROLES, KIOSK_ROLES } from '../../../../packages/domain/src/constants.js';
import { deny } from '../../../../packages/auth/src/authz.js';
import { centsToNumber, toCentsOrNull } from '../../../../packages/shared/src/money.js';
import { fail, forbidden } from '../../../../packages/shared/src/errors.js';
import { formatPhone, statusLabel, trim } from '../../../../packages/shared/src/text.js';
import { fmtDateTime } from '../../../../packages/shared/src/time.js';
import type { Ctx } from '../context.js';
import { computeTotals, fileReply, periodRange, type Column, type TableData } from './orders.js';

const C = (key: string, label: string, type?: Column['type'], total = false): Column => ({ key, label, type, total });
const amount = (v: unknown) => centsToNumber(toCentsOrNull(v as string) ?? 0);
type Row = Record<string, unknown>;

/** The one branch a person is confined to, or the branch they chose, or null for every branch. */
function branchScope(ctx: Ctx, asked: string | undefined): string | null {
  const want = trim(asked);
  if (KIOSK_ROLES.includes(ctx.p.role)) {
    if (!ctx.p.branchId) throw forbidden();
    if (want && want !== ctx.p.branchId) deny(ctx, 'report.branch', want);
    return ctx.p.branchId;
  }
  return want || null;
}
async function branchList(ctx: Ctx) {
  if (KIOSK_ROLES.includes(ctx.p.role)) return [];
  return (await ctx.db.query<{ id: string; name: string; vendor: string }>(
    `select b.id, b.name, v.name as vendor from public.branches b join public.vendors v on v.id = b.vendor_id
      where b.active or exists (select 1 from public.kiosk_orders o where o.branch_id = b.id) order by v.name, b.name`)).rows
    .map((b) => ({ branchId: b.id, name: `${b.vendor} – ${b.name}` }));
}
async function branchName(ctx: Ctx, id: string | null) {
  if (!id) return 'All branches';
  const b = (await ctx.db.query<{ name: string }>('select name from public.branches where id = $1', [id])).rows[0];
  if (!b) throw fail('Choose the branch.');
  return b.name;
}

/* ------------------------------------------------------------------ sales */

export interface SalesQuery { period?: string; from?: string; to?: string; branchId?: string; service?: string; view?: string; format?: string }
const SERVICE_LABEL: Record<string, string> = { SCREEN_PROTECTION: 'Screen protection', REPAIR: 'Repair' };
const PAYMENT_LABEL: Record<string, string> = { PARTNER_POS: 'Carrefour POS', CASH: 'Cash', CARD: 'Card' };
const VIEWS: Record<string, string> = { LIST: 'Every sale', DAY: 'By day', ITEM: 'By item', STAFF: 'By staff', BRANCH: 'By branch' };

async function buildSales(ctx: Ctx, p: SalesQuery) {
  const view = trim(p.view).toUpperCase() || 'LIST';
  if (!VIEWS[view]) throw fail('Choose how to show the sales.');
  const service = trim(p.service).toUpperCase();
  if (service && !SERVICE_LABEL[service]) throw fail('Choose the service.');
  const range = periodRange(p.period || 'monthly', p.from, p.to);
  if (range.from && range.to && range.from > range.to) throw fail('The first date is after the last date.');
  const branch = branchScope(ctx, p.branchId);
  const place = await branchName(ctx, branch);
  const params = [range.from || null, range.to || null, branch, service || null];
  const where = `o.status in ('COMPLETED','DELIVERED')
    and ($1::date is null or (o.paid_at at time zone 'Asia/Qatar')::date >= $1::date) and ($2::date is null or (o.paid_at at time zone 'Asia/Qatar')::date <= $2::date)
    and ($3::text is null or o.branch_id = $3) and ($4::text is null or o.service = $4)`;
  const sales = (await ctx.db.query<{ id: string; day: string; paid_at: Date; service: string; branch: string; customer_name: string | null; customer_phone: string | null;
    device: string | null; imei: string | null; total: string; payment_method: string | null; payment_reference: string | null; staff: string | null; staff_id: string; replacement: boolean }>(
    `select o.id, to_char(o.paid_at at time zone 'Asia/Qatar', 'YYYY-MM-DD') as day, o.paid_at, o.service, b.name as branch, o.customer_name, o.customer_phone, o.device, o.imei,
            o.total, o.payment_method, o.payment_reference, u.full_name as staff, o.created_by_staff as staff_id, o.replacement
       from public.kiosk_orders o join public.branches b on b.id = o.branch_id left join public.app_users u on u.id = o.created_by_staff
      where ${where} order by o.paid_at desc, o.id desc`, params)).rows;
  const lines = (await ctx.db.query<{ order_id: string; kind: string; name: string; sku: string | null; quantity: number; line_total: string; service: string }>(
    `select l.order_id, l.kind, l.name, s.sku, l.quantity, l.line_total, o.service from public.kiosk_order_lines l
       join public.kiosk_orders o on o.id = l.order_id left join public.kiosk_stock_items s on s.id = l.stock_item_id
      where ${where} order by l.order_id, l.line_no`, params)).rows;
  const waiting = (await ctx.db.query<{ n: number; total: string }>(
    `select count(*)::int as n, coalesce(sum(total), 0)::text as total from public.kiosk_orders o
      where o.status in ('AWAITING_PAYMENT','READY') and ($1::text is null or o.branch_id = $1) and ($2::text is null or o.service = $2)`, [branch, service || null])).rows[0]!;

  const itemsOf = new Map<string, string[]>(); const linesTotal = new Map<string, number>();
  for (const l of lines) {
    itemsOf.set(l.order_id, [...(itemsOf.get(l.order_id) ?? []), l.quantity > 1 ? `${l.quantity} x ${l.name}` : l.name]);
    linesTotal.set(l.order_id, (linesTotal.get(l.order_id) ?? 0) + (toCentsOrNull(l.line_total) ?? 0));
  }
  const cents = (s: (typeof sales)[number]) => toCentsOrNull(s.total) ?? 0;
  const sum = (list: typeof sales) => centsToNumber(list.reduce((a, s) => a + cents(s), 0));
  const count = (list: typeof sales, svc: string) => list.filter((s) => s.service === svc);
  const group = (keyOf: (s: (typeof sales)[number]) => string) => {
    const m = new Map<string, typeof sales>();
    for (const s of sales) m.set(keyOf(s), [...(m.get(keyOf(s)) ?? []), s]);
    return [...m.values()];
  };
  const split = (list: typeof sales): Row => ({
    count: list.length, protection: count(list, 'SCREEN_PROTECTION').length, protectionTotal: sum(count(list, 'SCREEN_PROTECTION')),
    repairs: count(list, 'REPAIR').length, repairTotal: sum(count(list, 'REPAIR')), total: sum(list),
  });
  const SPLIT = [C('protection', 'Screen protection sales', 'number', true), C('protectionTotal', `Screen protection (${CURRENCY})`, 'money', true), C('repairs', 'Repairs', 'number', true),
    C('repairTotal', `Repairs (${CURRENCY})`, 'money', true), C('count', 'Total sales', 'number', true), C('total', `Total (${CURRENCY})`, 'money', true)];

  let columns: Column[]; let rows: Row[];
  if (view === 'DAY') {
    columns = [C('day', 'Date'), ...SPLIT]; rows = group((s) => s.day).map((g) => ({ day: g[0]!.day, ...split(g) }));
  } else if (view === 'BRANCH') {
    columns = [C('branch', 'Branch'), ...SPLIT]; rows = group((s) => s.branch).map((g) => ({ branch: g[0]!.branch, ...split(g) })).sort((a, b) => Number((b as Row).total) - Number((a as Row).total));
  } else if (view === 'STAFF') {
    columns = [C('staff', 'Staff'), C('branch', 'Branch'), ...SPLIT];
    rows = group((s) => `${s.staff_id}|${s.branch}`).map((g) => ({ staff: g[0]!.staff ?? '', branch: g[0]!.branch, ...split(g) })).sort((a, b) => Number((b as Row).total) - Number((a as Row).total));
  } else if (view === 'ITEM') {
    columns = [C('service', 'Service'), C('sku', 'Part no.'), C('name', 'Item'), C('quantity', 'Qty sold', 'number', true), C('total', `Total (${CURRENCY})`, 'money', true)];
    const m = new Map<string, { service: string; sku: string; name: string; quantity: number; c: number }>();
    for (const l of lines) {
      const k = `${l.service}|${l.sku ?? ''}|${l.name}`;
      const x = m.get(k) ?? { service: SERVICE_LABEL[l.service] ?? l.service, sku: l.sku ?? '', name: l.name, quantity: 0, c: 0 };
      x.quantity += l.quantity; x.c += toCentsOrNull(l.line_total) ?? 0; m.set(k, x);
    }
    // The price agreed at the hand-over of a repair may differ from its lines: shown, so that the total is what was paid.
    const diff = sales.reduce((a, s) => a + cents(s) - (linesTotal.get(s.id) ?? 0), 0);
    rows = [...m.values()].sort((a, b) => b.c - a.c || a.name.localeCompare(b.name)).map(({ c, ...x }) => ({ ...x, total: centsToNumber(c) }));
    if (diff) rows.push({ service: '', sku: '', name: 'Price changed at collection', quantity: null, total: centsToNumber(diff) });
  } else {
    columns = [C('id', 'Reference'), C('paidAt', 'Paid'), C('branch', 'Branch'), C('service', 'Service'), C('items', 'Items'), C('total', `Total (${CURRENCY})`, 'money', true), C('customer', 'Customer'), C('phone', 'Mobile'),
      C('device', 'Device'), C('imei', 'IMEI / Serial'), C('payment', 'Payment'), C('reference', 'Receipt no.'), C('staff', 'Staff')];
    rows = sales.map((s) => ({ id: s.id, paidAt: fmtDateTime(s.paid_at), branch: s.branch, service: (SERVICE_LABEL[s.service] ?? s.service) + (s.replacement ? ' (replacement)' : ''),
      items: (itemsOf.get(s.id) ?? []).join(', '), customer: s.customer_name ?? '', phone: formatPhone(s.customer_phone ?? ''), device: s.device ?? '', imei: s.imei ?? '',
      payment: PAYMENT_LABEL[s.payment_method ?? ''] ?? s.payment_method ?? '', reference: s.payment_reference ?? '', staff: s.staff ?? '', total: amount(s.total) }));
  }
  // One branch: its name is in the heading, not in every row.
  if (branch && view !== 'BRANCH') columns = columns.filter((c) => c.key !== 'branch');
  const data: TableData = { title: 'Sales report', subtitle: VIEWS[view], columns, rows, totals: computeTotals(columns, rows),
    filters: [{ label: 'Branch', value: place }, { label: 'Period', value: range.label }, { label: 'Dates by', value: 'Payment date' }, { label: 'Service', value: service ? SERVICE_LABEL[service]! : 'All services' }] };
  const all = split(sales);
  return { data, view, place, range, summary: { sales: sales.length, total: all.total as number, protection: all.protection as number, protectionTotal: all.protectionTotal as number,
    repairs: all.repairs as number, repairTotal: all.repairTotal as number, waiting: waiting.n, waitingTotal: amount(waiting.total) } };
}

const SCREEN_ROWS = 500;
const onScreen = (d: TableData) => ({ columns: d.columns, rows: d.rows.slice(0, SCREEN_ROWS), rowCount: d.rows.length, totals: d.totals });

/** sales.report */
export async function salesReport(ctx: Ctx, p: SalesQuery) {
  const r = await buildSales(ctx, p);
  return { ok: true, currency: CURRENCY, place: r.place, period: r.range, view: r.view, views: Object.entries(VIEWS).filter(([k]) => k !== 'BRANCH' || !KIOSK_ROLES.includes(ctx.p.role)).map(([k, v]) => ({ id: k, label: v })),
    branches: await branchList(ctx), summary: r.summary, ...onScreen(r.data) };
}
/** sales.export */
export async function salesExport(ctx: Ctx, p: SalesQuery) {
  const r = await buildSales(ctx, p);
  return fileReply(ctx, r.data, p.format ?? 'xlsx', 'sales-report', { view: r.view, branch: r.place, period: r.range.label });
}

/* ------------------------------------------------------------------ stock in the warehouse */

export interface StockQuery { branchId?: string; section?: string; status?: string; format?: string }
const STOCK_STATUS: Record<string, string> = { ALL: 'All items', IN: 'In stock', LOW: 'Low stock', OUT: 'Out of stock' };

async function buildStock(ctx: Ctx, p: StockQuery) {
  const branch = branchScope(ctx, p.branchId);
  const costs = !COUNTER_ROLES.includes(ctx.p.role);
  const section = trim(p.section);
  const status = trim(p.status).toUpperCase() || 'ALL';
  if (!STOCK_STATUS[status]) throw fail('Choose which items to show.');
  const sections = (await ctx.db.query<{ id: string; name: string }>(`select id, name from public.kiosk_stock_sections where active and kind <> 'SERVICE' order by display_order, name`)).rows;
  const stores = (await ctx.db.query<{ id: string; name: string }>(
    `select s.branch_id as id, s.name from public.kiosk_stores s
      where ($1::text is null or s.branch_id = $1) and (s.active or exists (select 1 from public.kiosk_stock_levels l where l.branch_id = s.branch_id and l.quantity <> 0)) order by s.name`, [branch])).rows;
  const place = !branch ? 'All stores' : stores[0]?.name ?? await branchName(ctx, branch);

  if (section === 'RECEIVED_DEVICES') {
    const dev = (await ctx.db.query<{ id: string; branch: string; device: string; color_snapshot: string | null; imei: string | null; grade_code: string | null; status: string; device_received_at: Date | null; value: string | null }>(
      `select t.id, b.name as branch, concat_ws(' ', t.brand_snapshot, t.model_snapshot, t.storage_snapshot) as device, t.color_snapshot, coalesce(t.imei, t.serial_number) as imei, t.grade_code, t.status,
              t.device_received_at, t.final_customer_value as value
         from public.trade_ins t join public.branches b on b.id = t.branch_id
        where t.device_received and t.collected_at is null and ($1::text is null or t.branch_id = $1) order by t.device_received_at desc nulls last`, [branch])).rows;
    let columns = [C('id', 'Trade-in'), C('branch', 'Branch'), C('receivedAt', 'Received'), C('device', 'Device'), C('color', 'Colour'), C('imei', 'IMEI / Serial'), C('grade', 'Grade'), C('status', 'Status'), C('value', `Value (${CURRENCY})`, 'money', true)];
    if (branch) columns = columns.filter((c) => c.key !== 'branch');
    const rows = dev.map((d): Row => ({ id: d.id, branch: d.branch, receivedAt: fmtDateTime(d.device_received_at), device: d.device, color: d.color_snapshot ?? '', imei: d.imei ?? '', grade: d.grade_code ?? '',
      status: statusLabel(d.status), value: d.value === null ? null : amount(d.value) }));
    const data: TableData = { title: 'Warehouse stock report', subtitle: 'Received devices', columns, rows, totals: computeTotals(columns, rows), filters: [{ label: 'Store', value: place }, { label: 'Section', value: 'Received devices' }] };
    return { data, place, sections, costs, summary: { devices: rows.length, deviceValue: Number(data.totals.value ?? 0) } };
  }

  if (section && !sections.some((s) => s.id === section)) throw fail('Choose the section.');
  const items = (await ctx.db.query<{ id: string; sku: string | null; name: string; brand: string | null; model: string | null; section: string; low: number; cost: string | null; sell: string; only: string | null; active: boolean; levels: Record<string, number> | null }>(
    `select s.id, s.sku, s.name, br.name as brand, s.model, coalesce(sec.name, s.section) as section, s.low_stock_level as low, s.unit_cost as cost, s.sell_price as sell, s.branch_id as only, s.active,
            (select jsonb_object_agg(l.branch_id, l.quantity) from public.kiosk_stock_levels l where l.stock_item_id = s.id) as levels
       from public.kiosk_stock_items s left join public.kiosk_stock_sections sec on sec.id = s.section left join public.brands br on br.id = s.brand_id
      where sec.kind is distinct from 'SERVICE' and ($1::text is null or s.section = $1) and ($2::text is null or s.branch_id is null or s.branch_id = $2)
      order by sec.display_order, br.name nulls first, s.name`, [section || null, branch])).rows;
  const wide = stores.length > 1;
  let rows: Row[] = [];
  for (const i of items) {
    const at = stores.map((s) => ({ id: s.id, q: Number(i.levels?.[s.id] ?? 0), mine: !i.only || i.only === s.id }));
    const quantity = at.reduce((a, x) => a + x.q, 0);
    if (!i.active && !quantity) continue;
    const low = i.low > 0 && at.some((x) => x.mine && x.q <= i.low);
    const code = quantity <= 0 ? 'OUT' : low ? 'LOW' : 'IN';
    // "In stock" is everything there is, low or not; "Low" is what to order, so it holds what ran out as well when it has a level.
    if (status === 'IN' ? quantity <= 0 : status === 'LOW' ? !low : status === 'OUT' ? quantity > 0 : false) continue;
    const costC = toCentsOrNull(i.cost); const sellC = toCentsOrNull(i.sell) ?? 0;
    const r: Row = { sku: i.sku ?? '', name: i.name, brand: [i.brand, i.model].filter(Boolean).join(' · '), section: i.section, quantity, lowLevel: i.low || null, status: code === 'OUT' ? 'Out of stock' : code === 'LOW' ? 'Low' : 'In stock',
      code, sell: centsToNumber(sellC), sellValue: centsToNumber(sellC * quantity), cost: costC === null ? null : centsToNumber(costC), costValue: costC === null ? null : centsToNumber(costC * quantity) };
    for (const x of at) r[`st_${x.id}`] = x.q;
    rows.push(r);
  }
  const columns: Column[] = [C('sku', 'Part no.'), C('name', 'Item'), C('brand', 'Brand / model'), C('section', 'Section'),
    ...(wide ? stores.map((s) => C(`st_${s.id}`, s.name, 'number', true)) : []), C('quantity', wide ? 'Total qty' : 'Qty in store', 'number', true), C('lowLevel', 'Low level', 'number'), C('status', 'Status'),
    ...(costs ? [C('cost', `Unit cost (${CURRENCY})`, 'money'), C('costValue', `Value at cost (${CURRENCY})`, 'money', true)] : []),
    C('sell', `Selling price (${CURRENCY})`, 'money'), C('sellValue', `Value at selling price (${CURRENCY})`, 'money', true)];
  const totals = computeTotals(columns, rows);
  const summary = { items: rows.length, units: Number(totals.quantity ?? 0), low: rows.filter((r) => r.code === 'LOW').length, out: rows.filter((r) => r.code === 'OUT').length,
    sellValue: Number(totals.sellValue ?? 0), ...(costs ? { costValue: Number(totals.costValue ?? 0) } : {}) };
  // What is not for this person does not leave the server.
  if (!costs) rows = rows.map(({ cost: _c, costValue: _v, ...r }) => r);
  const data: TableData = { title: 'Warehouse stock report', subtitle: STOCK_STATUS[status], columns, rows, totals,
    filters: [{ label: 'Store', value: place }, { label: 'Section', value: sections.find((s) => s.id === section)?.name ?? 'All sections' }, { label: 'Items', value: STOCK_STATUS[status]! }] };
  return { data, place, sections, costs, summary };
}

/** stock.report */
export async function stockReport(ctx: Ctx, p: StockQuery) {
  const r = await buildStock(ctx, p);
  const stores = KIOSK_ROLES.includes(ctx.p.role) ? [] : (await ctx.db.query<{ id: string; name: string }>('select branch_id as id, name from public.kiosk_stores order by name')).rows.map((s) => ({ branchId: s.id, name: s.name }));
  return { ok: true, currency: CURRENCY, place: r.place, stores, sections: [...r.sections.map((s) => ({ sectionId: s.id, name: s.name })), { sectionId: 'RECEIVED_DEVICES', name: 'Received devices' }],
    statuses: Object.entries(STOCK_STATUS).map(([k, v]) => ({ id: k, label: v })), summary: r.summary, ...onScreen(r.data) };
}
/** stock.reportExport */
export async function stockReportExport(ctx: Ctx, p: StockQuery) {
  const r = await buildStock(ctx, p);
  return fileReply(ctx, r.data, p.format ?? 'xlsx', 'warehouse-stock', { store: r.place });
}
