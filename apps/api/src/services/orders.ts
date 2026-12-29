/**
 * Orders management, document data and reports (approved business update 2026-12-05).
 *
 *   orders.list / orders.export   search, filters, pagination, "select all filtered", XLSX/CSV export
 *   docs.get / docs.orders        the data behind each printable document (one document per order/payout)
 *   reports.run / reports.export  the report catalogue with period presets and totals
 *
 * Read-only. Vendor and branch scope come from the principal (never from a parameter). Printing or
 * exporting never changes a trade-in: issuance is confirmed only by vendor.issueVoucher.
 * Spreadsheet cells are protected against formula injection.
 */
import ExcelJS from 'exceljs';
import { CURRENCY, STATUS } from '../../../../packages/domain/src/constants.js';
import { ACK_LABEL, PAYOUT_ACTIONS, PAYOUT_INFO, VERIFICATION_LABEL, type AckStatus, type PayoutMethod } from '../../../../packages/domain/src/payout.js';
import { deny, isPlatformAdmin, loadTradeInScoped } from '../../../../packages/auth/src/authz.js';
import { fail, forbidden, notFound } from '../../../../packages/shared/src/errors.js';
import { centsToNumber, toCentsOrNull } from '../../../../packages/shared/src/money.js';
import { csvSafeCell, formatPhone, maskImei, statusLabel, trim } from '../../../../packages/shared/src/text.js';
import { businessDate, fmtDate, fmtDateTime, parseDayEnd, parseDayStart } from '../../../../packages/shared/src/time.js';
import type { Ctx } from '../context.js';
import { audit } from '../lib/audit.js';
import { newToken, type PayoutRow, type VoucherRecord } from './payouts.js';
import { updateById } from './sql.js';
import { Lookups, deviceLabel, m, type TradeInRow } from './views.js';

/* ===================================================================== the order dataset */

type Joined = PayoutRow & {
  vendor_name: string; vendor_code: string; settlement_mode: string; branch_name: string;
  vc_id: string | null; vc_number: string | null; vc_method: PayoutMethod | null; vc_issued_at: Date | null; vc_external_reference: string | null;
  vc_verification: string | null; vc_redemption_status: string | null; vc_redeemed_at: Date | null; vc_expires_at: Date | null;
  vc_issued_by_name: string | null; vc_issued_by: string | null; vc_remarks: string | null; vc_customer_mobile: string | null;
  vc_redeemed_by: string | null; vc_redeemed_branch_id: string | null; vc_redemption_reference: string | null; vc_value: string | null;
  s_kind: string | null; s_status: string | null; s_payment_reference: string | null; s_paid_at: Date | null; s_vendor_confirmed_at: Date | null;
  s_vendor_confirmed_by: string | null; open_issue: string | null;
};

const BASE_SQL = `
  select t.*, ve.name as vendor_name, ve.code as vendor_code, ve.settlement_mode, b.name as branch_name,
         vc.id as vc_id, vc.voucher_number as vc_number, vc.payout_method as vc_method, vc.issued_at as vc_issued_at,
         vc.external_reference as vc_external_reference, vc.issuance_verification as vc_verification,
         vc.redemption_status as vc_redemption_status, vc.redeemed_at as vc_redeemed_at, vc.expires_at as vc_expires_at,
         vc.issued_by_name as vc_issued_by_name, vc.issued_by as vc_issued_by, vc.remarks as vc_remarks, vc.customer_mobile as vc_customer_mobile,
         vc.redeemed_by as vc_redeemed_by, vc.redeemed_branch_id as vc_redeemed_branch_id, vc.redemption_reference as vc_redemption_reference,
         vc.customer_value as vc_value,
         s.kind as s_kind, s.status as s_status, s.payment_reference as s_payment_reference, s.paid_at as s_paid_at,
         s.vendor_confirmed_at as s_vendor_confirmed_at, s.vendor_confirmed_by as s_vendor_confirmed_by,
         (select pi.id from public.payout_issues pi where pi.trade_in_id = t.id and pi.status = 'OPEN' limit 1) as open_issue
    from public.trade_ins t
    join public.vendors ve on ve.id = t.vendor_id
    join public.branches b on b.id = t.branch_id
    left join public.vouchers vc on vc.id = t.voucher_id and vc.status = 'ISSUED'
    left join public.settlements s on s.id = t.settlement_id`;

export interface OrderFilters {
  vendorId?: string; branchId?: string; from?: string; to?: string; status?: string; payoutMethod?: string;
  issuanceStatus?: string; ackStatus?: string; settlementStatus?: string; search?: string; dateField?: string;
}

const ENDED = ['CANCELLED', 'CUSTOMER_DECLINED', 'DEVICE_RETURNED', 'RETURN_PENDING'];

function issuance(r: Joined): { code: string; label: string } {
  if (r.vc_id) return { code: 'ISSUED', label: 'Issued' };
  if (ENDED.includes(r.status) || (r.status === 'CLOSED' && !r.voucher_id)) return { code: 'NOT_APPLICABLE', label: 'Not applicable' };
  if (r.status === STATUS.DEVICE_RECEIVED || r.status === STATUS.AWAITING_VOUCHER) return { code: 'READY_TO_ISSUE', label: 'Ready to issue' };
  if (r.status === STATUS.CUSTOMER_ACCEPTED) return { code: 'AWAITING_HANDOVER', label: 'Approved — awaiting device handover' };
  if (r.status === STATUS.FINAL_OFFER_READY) return { code: 'AWAITING_CUSTOMER', label: 'Approved — awaiting customer acceptance' };
  return { code: 'NOT_READY', label: 'Not approved yet' };
}

function settlement(r: Joined): { code: string; label: string } {
  if (r.settlement_mode === 'INTERNAL' && r.vc_id) return { code: 'INTERNAL', label: 'Internal (no partner payment)' };
  if (r.settlement_id && r.s_kind === 'VENDOR_PAYMENT') {
    return r.s_status === 'CLOSED' ? { code: 'COMPLETED', label: 'Completed' } : { code: 'PAID', label: 'Paid — awaiting vendor confirmation' };
  }
  if (r.settlement_id) return { code: r.s_status === 'CLOSED' || r.s_status === 'PAID' ? 'COMPLETED' : 'IN_BATCH', label: `Batch settlement (${statusLabel(r.s_status)})` };
  if (r.vc_id && r.status === STATUS.READY_FOR_COLLECTION) {
    return ['CONFIRMED', 'NOT_REQUIRED'].includes(r.customer_ack_status)
      ? { code: 'ELIGIBLE', label: 'Eligible — awaiting payment' } : { code: 'AWAITING_CUSTOMER', label: 'Not eligible — awaiting customer confirmation' };
  }
  return { code: 'NOT_ELIGIBLE', label: 'Not eligible' };
}

function approval(r: Joined): string {
  if (r.owner_approved_at) return 'Approved';
  if (r.status === STATUS.AWAITING_OWNER_APPROVAL) return 'Pending approval';
  if (ENDED.includes(r.status)) return statusLabel(r.status);
  return 'Not approved yet';
}

const seesFullImei = (ctx: Ctx) => isPlatformAdmin(ctx.p);

export function orderView(ctx: Ctx, r: Joined) {
  const iss = issuance(r); const st = settlement(r);
  const method = (r.vc_method ?? r.payout_method ?? '') as PayoutMethod | '';
  const ack = (r.customer_ack_status ?? 'NOT_REQUIRED') as AckStatus;
  const amount = r.vc_value ?? r.final_customer_value;
  return {
    tradeInId: r.id, createdDate: fmtDateTime(r.created_at), createdAt: r.created_at, vendorId: r.vendor_id, vendorName: r.vendor_name,
    branchId: r.branch_id, branchName: r.branch_name, customerName: r.customer_name ?? '', customerPhone: formatPhone(r.customer_phone),
    device: deviceLabel(r), brand: r.brand_snapshot ?? '', model: r.model_snapshot ?? '', storage: r.storage_snapshot ?? '', color: r.color_snapshot ?? '',
    imei: seesFullImei(ctx) ? (r.imei ?? '') : maskImei(r.imei), grade: r.grade_code ?? '', estimatedValue: m(r.estimated_value),
    approvedValue: m(amount), currency: r.currency?.trim() || CURRENCY, approvalStatus: approval(r), approvedDate: fmtDateTime(r.owner_approved_at ?? null),
    status: r.status, statusLabel: statusLabel(r.status), payoutMethod: method, payoutMethodLabel: method ? PAYOUT_INFO[method]?.label ?? '' : '',
    issuanceStatus: iss.code, issuanceLabel: iss.label, payoutReference: r.vc_number ?? '', externalReference: r.vc_external_reference ?? '',
    issuedDate: fmtDateTime(r.vc_issued_at), issuedBy: r.vc_issued_by_name ? `${r.vc_issued_by_name} (${r.vc_issued_by ?? ''})` : (r.vc_issued_by ?? ''),
    verificationLabel: r.vc_verification ? VERIFICATION_LABEL[r.vc_verification as keyof typeof VERIFICATION_LABEL] ?? '' : '',
    ackStatus: ack, ackLabel: !r.vc_id && ack === 'NOT_REQUIRED' ? 'Not issued yet' : ACK_LABEL[ack], ackDate: fmtDateTime(r.customer_ack_at), openIssue: r.open_issue ?? '',
    settlementStatus: st.code, settlementLabel: st.label, settlementAmount: m(r.total_settlement), commission: m(r.commission_value),
    paymentReference: r.s_payment_reference ?? '', paymentDate: fmtDateTime(r.s_paid_at), vendorConfirmedDate: fmtDateTime(r.s_vendor_confirmed_at),
    redemptionStatus: r.vc_redemption_status ?? '', closedDate: fmtDateTime(r.closed_at ?? null),
  };
}
export type OrderView = ReturnType<typeof orderView>;

const DATE_FIELDS: Record<string, string> = {
  created: 't.created_at', approved: 't.owner_approved_at', issued: 'vc.issued_at', acknowledged: 't.customer_ack_at', paid: 's.paid_at',
};

/** The scoped, filtered rows (SQL filters), then the derived-status filters. */
async function loadOrders(ctx: Ctx, f: OrderFilters, opts: { ids?: string[] } = {}): Promise<Joined[]> {
  const params: unknown[] = []; const where: string[] = [];
  const add = (sql: string, v: unknown) => { params.push(v); where.push(sql.replace(/\?/g, `$${params.length}`)); };
  if (!ctx.p.isPlatform) {
    add('t.vendor_id = ?', ctx.p.vendorId);
    if (ctx.p.branchId) add('t.branch_id = ?', ctx.p.branchId);
  } else if (trim(f.vendorId)) add('t.vendor_id = ?', trim(f.vendorId));
  if (trim(f.branchId)) add('t.branch_id = ?', trim(f.branchId));
  if (opts.ids) add('t.id = any(?::text[])', opts.ids);
  const col = DATE_FIELDS[trim(f.dateField) || 'created'] ?? 't.created_at';
  const from = parseDayStart(f.from); const to = parseDayEnd(f.to);
  if (from) add(`${col} >= ?`, from);
  if (to) add(`${col} <= ?`, to);
  if (trim(f.status)) add('t.status = ?', trim(f.status).toUpperCase());
  if (trim(f.payoutMethod)) add('coalesce(vc.payout_method, t.payout_method) = ?', trim(f.payoutMethod).toUpperCase());
  if (trim(f.ackStatus)) add('t.customer_ack_status = ?', trim(f.ackStatus).toUpperCase());
  const q = trim(f.search).toLowerCase();
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const digits = q.replace(/\D/g, '');
    params.push(like);
    const li = params.length;
    let extra = '';
    if (digits.length >= 4) {
      params.push(`%${digits}%`);
      extra = ` or regexp_replace(coalesce(t.customer_phone,''), '\\D', '', 'g') like $${params.length} or coalesce(t.imei,'') like $${params.length}`;
    }
    where.push(`(lower(t.id || ' ' || coalesce(t.customer_name,'') || ' ' || coalesce(t.brand_snapshot,'') || ' ' || coalesce(t.model_snapshot,'') || ' ' || coalesce(vc.voucher_number,'') || ' ' || coalesce(t.imei,'')) like lower($${li})${extra})`);
  }
  const rows = (await ctx.db.query<Joined>(`${BASE_SQL} ${where.length ? `where ${where.join(' and ')}` : ''} order by t.created_at desc, t.id desc limit 20000`, params)).rows;
  const iss = trim(f.issuanceStatus).toUpperCase(); const st = trim(f.settlementStatus).toUpperCase();
  return rows.filter((r) => (!iss || issuance(r).code === iss || (iss === 'PENDING' && ['READY_TO_ISSUE', 'AWAITING_HANDOVER'].includes(issuance(r).code)))
    && (!st || settlement(r).code === st));
}

/** orders.list: one page plus the ids of everything that matches (selection across pages). */
export async function listOrders(ctx: Ctx, f: OrderFilters & { page?: number; pageSize?: number }) {
  const rows = await loadOrders(ctx, f);
  const size = Math.min(Math.max(Number(f.pageSize) || 25, 5), 200);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.min(Math.max(Number(f.page) || 1, 1), pages);
  const shown = rows.slice((page - 1) * size, page * size).map((r) => orderView(ctx, r));
  const total = rows.reduce((a, r) => a + (toCentsOrNull(r.vc_value ?? r.final_customer_value) ?? 0), 0);
  const L = new Lookups(ctx.db);
  const branches = (await ctx.db.query<{ id: string; name: string; vendor_id: string }>(
    `select id, name, vendor_id from public.branches where ($1::text is null or vendor_id = $1) and ($2::text is null or id = $2) order by vendor_id, display_order, name`,
    [ctx.p.isPlatform ? null : ctx.p.vendorId, ctx.p.branchId || null])).rows;
  const vendors = ctx.p.isPlatform ? (await ctx.db.query<{ id: string; name: string }>('select id, name from public.vendors order by name')).rows
    : [{ id: ctx.p.vendorId, name: (await L.vendor(ctx.p.vendorId))?.name ?? '' }];
  return {
    ok: true, total: rows.length, page, pages, pageSize: size, orders: shown, allIds: rows.slice(0, 5000).map((r) => r.id),
    totals: { approvedValue: centsToNumber(total) }, currency: CURRENCY,
    filterOptions: {
      vendors, branches: branches.map((b) => ({ id: b.id, name: b.name, vendorId: b.vendor_id })),
      payoutMethods: Object.values(PAYOUT_INFO).map((i) => ({ id: i.method, name: i.label })),
    },
  };
}

/* ===================================================================== spreadsheets */

export interface Column { key: string; label: string; type?: 'money' | 'number' | 'text' | 'date' | 'percent'; total?: boolean }
export interface TableData { title: string; subtitle?: string; filters: { label: string; value: string }[]; columns: Column[]; rows: Record<string, unknown>[]; totals: Record<string, number> }

const TRIGGER = new RegExp('^[=+\\-@\\t\\r\\n\\x00-\\x1f]|^[\\s\\u00a0\\u2028\\u2029]+[=+\\-@]');
/** Text that a spreadsheet could read as a formula is kept as text with a leading apostrophe. */
export const safeText = (v: unknown): string => {
  const s = v === null || v === undefined ? '' : String(v);
  return TRIGGER.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
};

export function computeTotals(columns: Column[], rows: Record<string, unknown>[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of columns) {
    if (!c.total) continue;
    const cents = rows.reduce((a, r) => a + (c.type === 'money' ? (toCentsOrNull(r[c.key]) ?? 0) : Math.round((Number(r[c.key]) || 0) * 100)), 0);
    out[c.key] = centsToNumber(cents);
  }
  return out;
}

export async function toXlsx(d: TableData): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Qatar Mobile Trade-In'; wb.created = new Date();
  const ws = wb.addWorksheet(d.title.slice(0, 31).replace(/[\\/?*[\]:]/g, ' '), {
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 } },
    headerFooter: { oddFooter: `&L${safeText(d.title)}&RPage &P of &N` },
  });
  const n = d.columns.length;
  ws.addRow([safeText(`Qatar Mobile Trade-In — ${d.title}`)]).font = { bold: true, size: 14, color: { argb: 'FF0B2341' } };
  ws.mergeCells(1, 1, 1, Math.max(1, n));
  ws.addRow([safeText(`Generated ${fmtDateTime(new Date())} (Qatar time)${d.subtitle ? ` · ${d.subtitle}` : ''}`)]).font = { size: 9, color: { argb: 'FF5A6472' } };
  ws.mergeCells(2, 1, 2, Math.max(1, n));
  for (const fl of d.filters) {
    ws.addRow([safeText(`${fl.label}: ${fl.value}`)]).font = { size: 9 };
    ws.mergeCells(ws.rowCount, 1, ws.rowCount, Math.max(1, n));
  }
  ws.addRow([]);
  const header = ws.addRow(d.columns.map((c) => safeText(c.label)));
  const headerRow = header.number;
  header.eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B2341' } };
    c.alignment = { vertical: 'middle', wrapText: true };
  });
  for (const r of d.rows) {
    ws.addRow(d.columns.map((c) => {
      const v = r[c.key];
      if (c.type === 'money' || c.type === 'number' || c.type === 'percent') return v === '' || v === null || v === undefined ? null : Number(v);
      return safeText(v);
    }));
  }
  if (Object.keys(d.totals).length) {
    const tr = ws.addRow(d.columns.map((c, i) => (i === 0 ? 'Total' : c.key in d.totals ? d.totals[c.key] : null)));
    tr.font = { bold: true };
    tr.eachCell((c) => { c.border = { top: { style: 'thin' } }; });
  }
  d.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    col.width = Math.min(42, Math.max(10, c.label.length + 2, ...d.rows.slice(0, 200).map((r) => String(r[c.key] ?? '').length + 2)));
    if (c.type === 'money') col.numFmt = '#,##0.00';
    if (c.type === 'percent') col.numFmt = '0.0"%"';
  });
  ws.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow, column: Math.max(1, n) } };
  ws.views = [{ state: 'frozen', ySplit: headerRow }];
  ws.pageSetup.printTitlesRow = `${headerRow}:${headerRow}`;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function toCsvText(d: TableData): string {
  const lines = [d.columns.map((c) => csvSafeCell(c.label)).join(',')];
  for (const r of d.rows) lines.push(d.columns.map((c) => csvSafeCell(r[c.key] ?? '')).join(','));
  if (Object.keys(d.totals).length) lines.push(d.columns.map((c, i) => csvSafeCell(i === 0 ? 'Total' : c.key in d.totals ? d.totals[c.key] : '')).join(','));
  return `﻿${lines.join('\r\n')}\r\n`;
}

export async function fileReply(ctx: Ctx, d: TableData, format: string, baseName: string, details: Record<string, unknown>) {
  const fmt = trim(format).toLowerCase() === 'csv' ? 'csv' : 'xlsx';
  const stamp = businessDate(new Date()).replace(/-/g, '');
  const fileName = `${baseName}-${stamp}.${fmt}`;
  const body = fmt === 'csv' ? Buffer.from(toCsvText(d), 'utf8') : await toXlsx(d);
  await audit(ctx, PAYOUT_ACTIONS.EXPORTED, 'REPORT', baseName, { details: { format: fmt, rows: d.rows.length, ...details } });
  return {
    ok: true, fileName, rows: d.rows.length,
    mimeType: fmt === 'csv' ? 'text/csv;charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    base64: body.toString('base64'),
  };
}

export const ORDER_COLUMNS: Column[] = [
  { key: 'tradeInId', label: 'Order reference' }, { key: 'createdDate', label: 'Created' }, { key: 'vendorName', label: 'Vendor' },
  { key: 'branchName', label: 'Branch' }, { key: 'customerName', label: 'Customer' }, { key: 'customerPhone', label: 'Registered mobile' },
  { key: 'device', label: 'Device' }, { key: 'imei', label: 'IMEI / Serial' }, { key: 'grade', label: 'Grade' },
  { key: 'approvedValue', label: 'Approved value (QAR)', type: 'money', total: true }, { key: 'approvalStatus', label: 'Approval' },
  { key: 'approvedDate', label: 'Approved' }, { key: 'statusLabel', label: 'Order status' }, { key: 'payoutMethodLabel', label: 'Payout method' },
  { key: 'issuanceLabel', label: 'Issuance' }, { key: 'payoutReference', label: 'Payout reference' }, { key: 'externalReference', label: 'External reference' },
  { key: 'issuedDate', label: 'Issued' }, { key: 'ackLabel', label: 'Customer acknowledgment' }, { key: 'ackDate', label: 'Acknowledged' },
  { key: 'settlementLabel', label: 'Settlement' }, { key: 'paymentReference', label: 'Payment reference' }, { key: 'paymentDate', label: 'Payment date' },
];

async function filterSummary(ctx: Ctx, f: OrderFilters & { period?: string }): Promise<{ label: string; value: string }[]> {
  const L = new Lookups(ctx.db);
  const out: { label: string; value: string }[] = [];
  const scopeVendor = ctx.p.isPlatform ? trim(f.vendorId) : ctx.p.vendorId;
  out.push({ label: 'Vendor', value: scopeVendor ? ((await L.vendor(scopeVendor))?.name ?? scopeVendor) : 'All vendors' });
  const br = ctx.p.branchId || trim(f.branchId);
  out.push({ label: 'Branch', value: br ? ((await L.branch(br))?.name ?? br) : 'All branches' });
  if (f.from || f.to) out.push({ label: 'Date range', value: `${trim(f.from) || '…'} to ${trim(f.to) || '…'}` });
  const map: [keyof OrderFilters, string][] = [['status', 'Order status'], ['payoutMethod', 'Payout method'], ['issuanceStatus', 'Issuance'],
    ['ackStatus', 'Customer acknowledgment'], ['settlementStatus', 'Settlement'], ['search', 'Search']];
  for (const [k, label] of map) if (trim(f[k])) out.push({ label, value: statusLabel(trim(f[k])) });
  return out;
}

/** orders.export: the selected orders, or every order matching the filters. */
export async function exportOrders(ctx: Ctx, f: OrderFilters & { ids?: string[]; format?: string }) {
  const ids = Array.isArray(f.ids) && f.ids.length ? f.ids.slice(0, 5000) : undefined;
  const rows = (await loadOrders(ctx, ids ? { ...f, issuanceStatus: '', settlementStatus: '' } : f, { ids })).slice(0, 5000).map((r) => orderView(ctx, r));
  const d: TableData = {
    title: 'Trade-In Orders', subtitle: ids ? `${rows.length} selected order(s)` : `${rows.length} order(s) matching the filters`,
    filters: await filterSummary(ctx, f), columns: ORDER_COLUMNS, rows, totals: computeTotals(ORDER_COLUMNS, rows),
  };
  return fileReply(ctx, d, f.format ?? 'xlsx', 'trade-in-orders', { selected: !!ids });
}

/* ===================================================================== documents */

const QM_VOUCHER_TERMS = [
  'Redeemable for products and services at Qatar Mobile branches only.',
  'Valid for one use only; the full value is applied in a single transaction. No change is given.',
  'Not exchangeable for cash, not transferable and not refundable.',
  'Present this voucher (printed or on screen) with the QR code at the time of purchase.',
  'Qatar Mobile may verify the voucher electronically; a redeemed, expired or cancelled voucher is not valid.',
];
const QM_VOUCHER_TERMS_AR = [
  'تُستبدل لدى فروع قطر موبايل فقط مقابل المنتجات والخدمات.',
  'صالحة للاستخدام مرة واحدة فقط وتُطبق قيمتها كاملة في عملية واحدة، ولا يُرد الباقي.',
  'غير قابلة للاستبدال نقدًا أو التحويل أو الاسترداد.',
  'يُرجى تقديم القسيمة (مطبوعة أو على الشاشة) مع رمز QR عند الشراء.',
  'يحق لقطر موبايل التحقق من القسيمة إلكترونيًا، والقسيمة المستبدلة أو المنتهية أو الملغاة غير صالحة.',
];

async function ensureVerifyToken(ctx: Ctx, t: PayoutRow): Promise<string> {
  if (t.verify_token) return t.verify_token;
  const token = newToken();
  await updateById(ctx.db, 'trade_ins', t.id, { verify_token: token });
  return token;
}

async function joinedById(ctx: Ctx, id: string): Promise<Joined> {
  const r = (await ctx.db.query<Joined>(`${BASE_SQL} where t.id = $1`, [id])).rows[0];
  if (!r) throw notFound('Trade-in not found.');
  return r;
}

async function evaluationData(ctx: Ctx, t: Joined) {
  if (!t.inspection_id) return null;
  const ins = (await ctx.db.query<{
    id: string; technician: string | null; started_at: Date | null; completed_at: Date | null; imei_match: boolean; answers: Record<string, unknown>;
    battery_health: number | null; activation_lock: boolean; condition_score: string | null; grade_code: string | null; blocked_reason: string | null;
    technician_notes: string | null; status: string; scanned_imei: string | null;
  }>('select * from public.inspections where id = $1', [t.inspection_id])).rows[0];
  if (!ins) return null;
  const rules = (await ctx.db.query<{ code: string; group_name: string; question: string; good_label: string; bad_label: string; score_impact: string; display_order: number }>(
    'select code, group_name, question, good_label, bad_label, score_impact, display_order from public.inspection_rules order by display_order, code')).rows;
  const photos = (await ctx.db.query<{ n: number }>('select count(*)::int as n from public.inspection_photos where inspection_id = $1', [ins.id])).rows[0]?.n ?? 0;
  const L = new Lookups(ctx.db);
  const checks = rules.filter((r) => r.code in (ins.answers ?? {})).map((r) => {
    const v = (ins.answers ?? {})[r.code];
    const good = v === true || v === 'true' || (typeof v === 'number' && v >= 50);
    return { code: r.code, group: r.group_name, question: r.question, result: good ? (r.good_label || 'Pass') : (r.bad_label || 'Fail'), pass: good, impact: Number(r.score_impact) || 0 };
  });
  return {
    inspectionId: ins.id, technician: ins.technician ?? t.technician ?? '', startedDate: fmtDateTime(ins.started_at), evaluationDate: fmtDateTime(ins.completed_at),
    imeiMatch: ins.imei_match, batteryHealth: ins.battery_health, activationLock: ins.activation_lock, conditionScore: ins.condition_score === null ? null : Number(ins.condition_score),
    grade: ins.grade_code ?? t.grade_code ?? '', gradeName: await L.gradeName(ins.grade_code ?? t.grade_code), blockedReason: ins.blocked_reason ?? '',
    notes: ins.technician_notes ?? '', status: ins.status, photos, checks,
    valuation: {
      basePrice: m(t.base_price_snapshot), gradePercentage: t.grade_percentage_snapshot === null ? null : Number(t.grade_percentage_snapshot),
      calculatedValue: m(t.calculated_grade_value), manualAdjustment: m(t.manual_adjustment), adjustmentReason: t.manual_adjustment_reason ?? '',
      finalValue: m(t.final_customer_value), estimatedValue: m(t.estimated_value), currency: t.currency?.trim() || CURRENCY,
    },
  };
}

async function orderDocument(ctx: Ctx, t: Joined) {
  const token = await ensureVerifyToken(ctx, t);
  const v = { ...orderView(ctx, t), imei: t.imei ?? '' }; // the full IMEI on the printed order (owner request 2026-12-18)
  const ev = await evaluationData(ctx, t);
  return {
    type: 'ORDER', ...v, verifyToken: token, verifyPath: `/?verify=${token}`, gradeName: ev?.gradeName ?? '',
    evaluation: ev ? { grade: ev.grade, gradeName: ev.gradeName, conditionScore: ev.conditionScore, batteryHealth: ev.batteryHealth, technician: ev.technician, evaluationDate: ev.evaluationDate, imeiMatch: ev.imeiMatch } : null,
    dates: {
      submitted: fmtDateTime(t.created_at), evaluated: ev?.evaluationDate ?? '', approved: fmtDateTime(t.owner_approved_at ?? null),
      accepted: fmtDateTime(t.accepted_at), received: fmtDateTime(t.device_received_at), issued: fmtDateTime(t.vc_issued_at),
      acknowledged: fmtDateTime(t.customer_ack_at), paid: fmtDateTime(t.s_paid_at), closed: fmtDateTime(t.closed_at ?? null),
    },
  };
}

async function payoutDocument(ctx: Ctx, t: Joined, forCustomer: boolean) {
  if (!t.voucher_id) throw fail('No payout has been issued for this trade-in yet.');
  const v = (await ctx.db.query<VoucherRecord>('select * from public.vouchers where id = $1', [t.voucher_id])).rows[0];
  if (!v) throw fail('No payout has been issued for this trade-in yet.');
  const info = PAYOUT_INFO[v.payout_method];
  const L = new Lookups(ctx.db);
  const vendor = await L.vendor(t.vendor_id);
  const branch = await L.branch(t.branch_id);
  const expired = !!v.expires_at && new Date(v.expires_at).getTime() < Date.now();
  const validity = v.status === 'VOIDED' ? 'Cancelled' : v.redemption_status === 'REDEEMED' ? 'Redeemed' : expired ? 'Expired' : 'Valid';
  const doc: Record<string, unknown> = {
    type: v.payout_method === 'QM_VOUCHER' ? 'QM_VOUCHER' : v.payout_method === 'CASH' ? 'CASH_RECEIPT' : 'EXTERNAL_CONFIRMATION',
    method: v.payout_method, methodLabel: info.label, methodLabelAr: info.labelAr, number: v.voucher_number, tradeInId: t.id,
    amount: m(v.customer_value), currency: v.currency?.trim() || CURRENCY, customerName: t.customer_name ?? '',
    customerMobile: formatPhone(v.customer_mobile ?? t.customer_phone), vendor: vendor?.name ?? '', vendorCode: vendor?.code ?? '',
    branch: branch?.name ?? '', branchAddress: branch?.address ?? '', device: deviceLabel(t), identifierLabel: (t as { identifier_type?: string | null }).identifier_type === 'SERIAL' ? 'Serial number' : 'IMEI', // The full IMEI on every printed document: it identifies the device (owner request 2026-12-18).
    imei: t.imei ?? '',
    issuedDate: fmtDateTime(v.issued_at), issuedDay: fmtDate(v.issued_at), issuedBy: v.issued_by_name ?? '', employeeId: v.issued_by ?? '',
    externalReference: v.external_reference ?? '', remarks: forCustomer ? '' : (v.remarks ?? ''), status: v.status,
    verification: v.issuance_verification, verificationLabel: VERIFICATION_LABEL[v.issuance_verification as keyof typeof VERIFICATION_LABEL] ?? '',
    ackStatus: t.customer_ack_status, ackLabel: ACK_LABEL[t.customer_ack_status], ackDate: fmtDateTime(t.customer_ack_at),
    approvedDate: fmtDateTime(t.owner_approved_at ?? null),
  };
  if (v.payout_method === 'QM_VOUCHER') {
    Object.assign(doc, {
      qrToken: v.qr_token ?? '', verifyPath: v.qr_token ? `/?verify=${v.qr_token}` : '', expiresDate: fmtDate(v.expires_at),
      validity, redemptionStatus: v.redemption_status, redeemedDate: fmtDateTime(v.redeemed_at),
      redeemedBranch: (await L.branch(v.redeemed_branch_id))?.name ?? '', terms: QM_VOUCHER_TERMS, termsAr: QM_VOUCHER_TERMS_AR,
    });
  }
  else {
    // Every receipt carries a QR code that verifies it (owner request 2026-12-14): the trade-in's own
    // verification token, the same one the trade-in order prints.
    doc.verifyPath = `/?verify=${await ensureVerifyToken(ctx, t)}`;
  }
  if (forCustomer) {
    // The customer's receipt: no staff id; for a partner-paid payout (Carrefour) the reference the
    // customer can quote to Carrefour, not Qatar Mobile's internal number.
    doc.employeeId = '';
    if (info.mobileIsAccount) doc.number = v.external_reference || t.id;
  }
  if (info.mobileIsAccount) {
    doc.disclaimer = v.payout_method === 'CARREFOUR_CLUB_CREDIT'
      // Qatar Mobile's device receipt (owner request 2026-12-15): never says the points were added.
      ? `Qatar Mobile received this device. MY CLUB points are added by ${vendor?.name ?? 'Carrefour'} only, at ${vendor?.name ?? 'Carrefour'} Customer Service, on presentation of this receipt. This receipt is not cash.`
      : `This is a confirmation that ${vendor?.name ?? 'the vendor'} issued ${info.label} outside the Qatar Mobile system against the customer's registered mobile number. It is not a Qatar Mobile voucher and cannot be redeemed at Qatar Mobile.`;
  }
  return doc;
}

async function settlementDocument(ctx: Ctx, p: { paymentId?: string; vendorId?: string; month?: string }) {
  const L = new Lookups(ctx.db);
  const lineCols = `t.id, t.branch_id, t.final_customer_value, t.total_settlement, t.commission_value, t.customer_ack_at, t.customer_ack_status,
      t.settlement_id, t.status, vc.voucher_number, vc.issued_at, vc.external_reference, vc.payout_method, s.payment_reference, s.paid_at,
      s.status as s_status, s.vendor_confirmed_at, s.vendor_confirmed_by`;
  type Line = { id: string; branch_id: string; final_customer_value: string; total_settlement: string; commission_value: string; customer_ack_at: Date | null;
    customer_ack_status: string; settlement_id: string | null; status: string; voucher_number: string | null; issued_at: Date | null; external_reference: string | null;
    payout_method: string | null; payment_reference: string | null; paid_at: Date | null; s_status: string | null; vendor_confirmed_at: Date | null; vendor_confirmed_by: string | null };
  let vendorId = ''; let lines: Line[] = []; let title = ''; let reference = ''; let periodLabel = '';
  let payments: { id: string; reference: string; paidDate: string; amount: number; status: string; confirmedBy: string; confirmedDate: string }[] = [];
  const payRow = async (where: string, args: unknown[]) => (await ctx.db.query<{ id: string; payment_reference: string | null; paid_at: Date | null; settlement_total: string; status: string; vendor_confirmed_by: string | null; vendor_confirmed_at: Date | null; period_from: Date | null; period_to: Date | null; vendor_id: string }>(
    `select id, payment_reference, paid_at, settlement_total, status, vendor_confirmed_by, vendor_confirmed_at, period_from, period_to, vendor_id
       from public.settlements where kind = 'VENDOR_PAYMENT' and ${where} order by paid_at`, args)).rows;
  if (trim(p.paymentId)) {
    const s = (await payRow('id = $1', [trim(p.paymentId)]))[0];
    if (!s || (!ctx.p.isPlatform && s.vendor_id !== ctx.p.vendorId)) { deny(ctx, 'object.payment', trim(p.paymentId)); throw notFound('Payment not found.'); }
    vendorId = s.vendor_id; reference = s.id; title = 'Settlement Payment Statement';
    periodLabel = `${fmtDate(s.period_from)} – ${fmtDate(s.period_to)}`;
    lines = (await ctx.db.query<Line>(`select ${lineCols} from public.trade_ins t left join public.vouchers vc on vc.id = t.voucher_id
        left join public.settlements s on s.id = t.settlement_id where t.settlement_id = $1 order by t.id`, [s.id])).rows;
    payments = [{ id: s.id, reference: s.payment_reference ?? '', paidDate: fmtDateTime(s.paid_at), amount: m(s.settlement_total), status: s.status === 'CLOSED' ? 'Confirmed by vendor' : 'Awaiting vendor confirmation', confirmedBy: s.vendor_confirmed_by ?? '', confirmedDate: fmtDateTime(s.vendor_confirmed_at) }];
  } else {
    vendorId = ctx.p.isPlatform ? trim(p.vendorId) : ctx.p.vendorId;
    if (!vendorId) throw fail('Choose the vendor.');
    const month = /^\d{4}-\d{2}$/.test(trim(p.month)) ? trim(p.month) : businessDate(new Date()).slice(0, 7);
    const [y, mo] = month.split('-').map(Number) as [number, number];
    const from = parseDayStart(`${month}-01`)!;
    const next = mo === 12 ? `${y + 1}-01-01` : `${y}-${String(mo + 1).padStart(2, '0')}-01`;
    const to = parseDayStart(next)!;
    reference = `STM-${(await L.vendor(vendorId))?.code ?? 'V'}-${month.replace('-', '')}`; title = 'Monthly Settlement Statement';
    periodLabel = new Date(Date.UTC(y, mo - 1, 15)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    // Eligible: payouts the customer confirmed (or that needed no confirmation) in the month.
    lines = (await ctx.db.query<Line>(`select ${lineCols} from public.trade_ins t join public.vouchers vc on vc.id = t.voucher_id and vc.status = 'ISSUED'
        left join public.settlements s on s.id = t.settlement_id
        where t.vendor_id = $1 and t.customer_ack_status in ('CONFIRMED','NOT_REQUIRED')
          and coalesce(t.customer_ack_at, vc.issued_at) >= $2 and coalesce(t.customer_ack_at, vc.issued_at) < $3 order by coalesce(t.customer_ack_at, vc.issued_at), t.id`,
      [vendorId, from, to])).rows;
    payments = (await payRow('vendor_id = $1 and paid_at >= $2 and paid_at < $3', [vendorId, from, to])).map((s) => ({
      id: s.id, reference: s.payment_reference ?? '', paidDate: fmtDateTime(s.paid_at), amount: m(s.settlement_total),
      status: s.status === 'CLOSED' ? 'Confirmed by vendor' : 'Awaiting vendor confirmation', confirmedBy: s.vendor_confirmed_by ?? '', confirmedDate: fmtDateTime(s.vendor_confirmed_at),
    }));
  }
  const vendor = await L.vendor(vendorId);
  const mode = (await ctx.db.query<{ settlement_mode: string }>('select settlement_mode from public.vendors where id = $1', [vendorId])).rows[0]?.settlement_mode ?? 'VENDOR_PAYMENT';
  const out = [];
  let eligible = 0; let paid = 0;
  for (const l of lines) {
    const amt = toCentsOrNull(l.total_settlement) ?? 0;
    const isPaid = !!l.settlement_id && (l.s_status === 'PAID' || l.s_status === 'CLOSED');
    eligible += amt; if (isPaid) paid += amt;
    out.push({
      tradeInId: l.id, branch: (await L.branch(l.branch_id))?.name ?? '', approvedAmount: m(l.final_customer_value), commission: m(l.commission_value),
      payoutReference: l.voucher_number ?? '', issuedDate: fmtDate(l.issued_at), externalReference: l.external_reference ?? '',
      payoutMethod: l.payout_method ? PAYOUT_INFO[l.payout_method as PayoutMethod]?.label ?? '' : '', ackDate: fmtDate(l.customer_ack_at),
      settlementAmount: centsToNumber(amt), paymentReference: isPaid ? (l.payment_reference ?? '') : '', paymentDate: isPaid ? fmtDate(l.paid_at) : '',
      outstanding: centsToNumber(isPaid ? 0 : amt), vendorConfirmation: l.vendor_confirmed_at ? fmtDate(l.vendor_confirmed_at) : '',
      status: mode === 'INTERNAL' ? 'Internal' : l.s_status === 'CLOSED' ? 'Completed' : isPaid ? 'Paid — awaiting confirmation' : 'Outstanding',
    });
  }
  return {
    type: 'SETTLEMENT', title, reference, period: periodLabel, vendor: vendor?.name ?? '', vendorCode: vendor?.code ?? '', settlementMode: mode,
    lines: out, payments, currency: CURRENCY,
    totals: { transactions: out.length, eligible: centsToNumber(eligible), paid: centsToNumber(paid), outstanding: centsToNumber(eligible - paid),
      paymentsTotal: centsToNumber(payments.reduce((a, x) => a + (toCentsOrNull(x.amount) ?? 0), 0)) },
    vendorConfirmed: payments.length > 0 && payments.every((x) => x.status === 'Confirmed by vendor'),
  };
}

const STAFF_DOC_ROLES = ['SUPER_ADMIN', 'QM_ADMIN', 'ACCOUNTANT', 'VENDOR_ADMIN', 'VENDOR_MANAGER', 'VENDOR_STAFF', 'TECHNICIAN', 'KIOSK_AGENT', 'KIOSK_ADMIN', 'STORE_MANAGER'];

/** docs.get: one document's data. ORDER, EVALUATION, PAYOUT (voucher / cash receipt / Carrefour confirmation), SETTLEMENT. */
export async function getDocument(ctx: Ctx, p: { type: string; id?: string; vendorId?: string; month?: string }) {
  const type = trim(p.type).toUpperCase();
  if (!STAFF_DOC_ROLES.includes(ctx.p.role)) { deny(ctx, 'docs.role', ctx.p.role); throw forbidden(); }
  if (ctx.p.role === 'TECHNICIAN' && type !== 'ORDER' && type !== 'EVALUATION') { deny(ctx, 'docs.technician', type); throw forbidden(); }
  if (type === 'SETTLEMENT') {
    if (!['SUPER_ADMIN', 'QM_ADMIN', 'ACCOUNTANT', 'VENDOR_ADMIN', 'VENDOR_MANAGER'].includes(ctx.p.role) || ctx.p.branchId) { deny(ctx, 'docs.settlement', ctx.p.role); throw forbidden(); }
    return { ok: true, document: await settlementDocument(ctx, { paymentId: p.id, vendorId: p.vendorId, month: p.month }) };
  }
  const t0 = await loadTradeInScoped<PayoutRow>(ctx, p.id);
  const t = await joinedById(ctx, t0.id);
  if (type === 'ORDER') return { ok: true, document: await orderDocument(ctx, t) };
  if (type === 'EVALUATION') {
    const ev = await evaluationData(ctx, t);
    if (!ev) throw fail('This trade-in has not been evaluated yet.');
    // Every printed document carries a reference QR code (owner request 2026-12-18): the trade-in's verification token.
    const idDoc = t as unknown as { customer_id_document?: string | null; data_consent_at?: Date | null };
    return { ok: true, document: { type: 'EVALUATION', ...orderView(ctx, t), imei: t.imei ?? '', evaluation: ev, verifyPath: `/?verify=${await ensureVerifyToken(ctx, t)}`,
      // Printed on the kiosk's acknowledgement for the customer to sign (owner request 2026-12-19).
      idDocument: idDoc.customer_id_document ?? '', dataConsent: !!idDoc.data_consent_at } };
  }
  if (type === 'PAYOUT') return { ok: true, document: await payoutDocument(ctx, t, false) };
  throw fail('Unknown document type.');
}

/** docs.orders: several order documents for bulk printing (each prints as its own page). */
export async function getOrderDocuments(ctx: Ctx, p: { ids: string[] }) {
  const ids = [...new Set((p.ids ?? []).map((x) => trim(x)).filter(Boolean))].slice(0, 100);
  if (!ids.length) throw fail('Select at least one order.');
  const rows = await loadOrders(ctx, {}, { ids });
  const docs = [];
  for (const id of ids) {
    const r = rows.find((x) => x.id === id);
    if (r) docs.push(await orderDocument(ctx, r));
  }
  return { ok: true, documents: docs, skipped: ids.length - docs.length };
}

/** customer.document: the customer's own payout document (voucher / receipt / confirmation) or order. */
export async function customerDocument(ctx: Ctx, p: { tradeInId: string; type?: string }) {
  const t0 = await loadTradeInScoped<PayoutRow>(ctx, p.tradeInId);
  const t = await joinedById(ctx, t0.id);
  const type = trim(p.type).toUpperCase() || 'PAYOUT';
  if (type === 'ORDER') {
    const d = await orderDocument(ctx, t);
    for (const k of ['commission', 'settlementAmount', 'settlementStatus', 'settlementLabel', 'paymentReference', 'paymentDate', 'vendorConfirmedDate'] as const) delete (d as Record<string, unknown>)[k];
    return { ok: true, document: d };
  }
  return { ok: true, document: await payoutDocument(ctx, t, true) };
}

/* ===================================================================== reports */

export const REPORTS: Record<string, { title: string; dateField: string; dateLabel: string }> = {
  ALL_ORDERS: { title: 'All Trade-In Orders', dateField: 'created', dateLabel: 'Order date' },
  APPROVED: { title: 'Approved Orders', dateField: 'approved', dateLabel: 'Approval date' },
  PENDING_ISSUANCE: { title: 'Pending Credit or Voucher Issuance', dateField: 'approved', dateLabel: 'Approval date' },
  ISSUED: { title: 'Issued Credits and Vouchers', dateField: 'issued', dateLabel: 'Issue date' },
  CASH: { title: 'Cash Payments', dateField: 'issued', dateLabel: 'Payment date' },
  PENDING_ACK: { title: 'Pending Customer Acknowledgment', dateField: 'issued', dateLabel: 'Issue date' },
  CONFIRMED: { title: 'Customer Confirmed Orders', dateField: 'acknowledged', dateLabel: 'Confirmation date' },
  ISSUES: { title: 'Reported Payout Issues', dateField: 'reported', dateLabel: 'Reported date' },
  REDEMPTIONS: { title: 'Voucher Redemption Report', dateField: 'issued', dateLabel: 'Issue date' },
  OUTSTANDING: { title: 'Outstanding Financial Settlements', dateField: 'issued', dateLabel: 'Issue date' },
  MONTHLY_SETTLEMENT: { title: 'Monthly Settlement Report', dateField: 'acknowledged', dateLabel: 'Eligibility date' },
  COMPLETED_SETTLEMENTS: { title: 'Completed Settlements', dateField: 'closed', dateLabel: 'Completion date' },
  BRANCH_PERFORMANCE: { title: 'Branch Performance', dateField: 'created', dateLabel: 'Order date' },
  DEVICE_PERFORMANCE: { title: 'Device and Model Performance', dateField: 'created', dateLabel: 'Order date' },
};

/** daily = today, weekly = the last 7 days, monthly = this month, yearly = this year (Qatar dates); custom = as given. */
export function periodRange(period: string, from?: string, to?: string): { from: string; to: string; label: string } {
  const today = businessDate(new Date());
  const p = trim(period).toLowerCase();
  if (p === 'daily') return { from: today, to: today, label: `Daily — ${today}` };
  if (p === 'weekly') { const s = businessDate(new Date(Date.now() - 6 * 86_400_000)); return { from: s, to: today, label: `Weekly — ${s} to ${today}` }; }
  if (p === 'monthly') return { from: `${today.slice(0, 7)}-01`, to: today, label: `Monthly — ${today.slice(0, 7)}` };
  if (p === 'yearly') return { from: `${today.slice(0, 4)}-01-01`, to: today, label: `Yearly — ${today.slice(0, 4)}` };
  const f = trim(from); const t = trim(to);
  return { from: f, to: t, label: f || t ? `Custom — ${f || '…'} to ${t || '…'}` : 'All dates' };
}

const C = (key: string, label: string, type?: Column['type'], total = false): Column => ({ key, label, type, total });

export async function runReport(ctx: Ctx, p: OrderFilters & { report?: string; period?: string }): Promise<{ data: TableData; key: string }> {
  const key = trim(p.report).toUpperCase() || 'ALL_ORDERS';
  const def = REPORTS[key];
  if (!def) throw fail('Choose a report.');
  const range = periodRange(p.period ?? '', p.from, p.to);
  const filters = [{ label: 'Period', value: range.label }, { label: 'Dates by', value: def.dateLabel }, ...(await filterSummary(ctx, { ...p, from: undefined, to: undefined }))];
  const base: OrderFilters = { ...p, from: range.from, to: range.to, dateField: def.dateField };
  const views = async (f: OrderFilters) => (await loadOrders(ctx, f)).map((r) => orderView(ctx, r));
  let columns: Column[] = []; let rows: Record<string, unknown>[] = [];

  switch (key) {
    case 'ALL_ORDERS':
      columns = ORDER_COLUMNS; rows = await views(base); break;
    case 'APPROVED':
      columns = [C('tradeInId', 'Order reference'), C('approvedDate', 'Approved'), C('vendorName', 'Vendor'), C('branchName', 'Branch'), C('customerName', 'Customer'),
        C('customerPhone', 'Registered mobile'), C('device', 'Device'), C('grade', 'Grade'), C('estimatedValue', 'Estimate (QAR)', 'money', true),
        C('approvedValue', 'Approved value (QAR)', 'money', true), C('statusLabel', 'Order status'), C('payoutMethodLabel', 'Payout method'), C('issuanceLabel', 'Issuance')];
      rows = (await views(base)).filter((r) => r.approvalStatus === 'Approved'); break;
    case 'PENDING_ISSUANCE':
      columns = [C('tradeInId', 'Order reference'), C('approvedDate', 'Approved'), C('vendorName', 'Vendor'), C('branchName', 'Branch'), C('customerName', 'Customer'),
        C('customerPhone', 'Registered mobile'), C('device', 'Device'), C('approvedValue', 'Approved value (QAR)', 'money', true), C('payoutMethodLabel', 'Payout method'), C('issuanceLabel', 'Issuance status')];
      rows = (await views(base)).filter((r) => ['READY_TO_ISSUE', 'AWAITING_HANDOVER', 'AWAITING_CUSTOMER'].includes(r.issuanceStatus)); break;
    case 'ISSUED':
      columns = [C('payoutReference', 'Payout reference'), C('tradeInId', 'Order reference'), C('issuedDate', 'Issued'), C('vendorName', 'Vendor'), C('branchName', 'Branch'),
        C('payoutMethodLabel', 'Method'), C('customerName', 'Customer'), C('customerPhone', 'Registered mobile (account)'), C('approvedValue', 'Amount (QAR)', 'money', true),
        C('externalReference', 'External reference'), C('issuedBy', 'Issued by (employee)'), C('verificationLabel', 'Verification'), C('ackLabel', 'Customer acknowledgment')];
      rows = (await views(base)).filter((r) => r.issuanceStatus === 'ISSUED' && r.payoutMethod !== 'CASH'); break;
    case 'CASH':
      columns = [C('payoutReference', 'Receipt number'), C('tradeInId', 'Order reference'), C('issuedDate', 'Payment date'), C('branchName', 'Branch'), C('customerName', 'Customer'),
        C('customerPhone', 'Registered mobile'), C('approvedValue', 'Cash amount (QAR)', 'money', true), C('issuedBy', 'Paid by (employee)'), C('ackLabel', 'Customer acknowledgment'), C('ackDate', 'Acknowledged')];
      rows = await views({ ...base, payoutMethod: 'CASH' }); rows = rows.filter((r) => r.issuanceStatus === 'ISSUED'); break;
    case 'PENDING_ACK':
      columns = [C('tradeInId', 'Order reference'), C('issuedDate', 'Issued'), C('vendorName', 'Vendor'), C('branchName', 'Branch'), C('customerName', 'Customer'),
        C('customerPhone', 'Registered mobile'), C('payoutMethodLabel', 'Method'), C('payoutReference', 'Payout reference'), C('approvedValue', 'Amount (QAR)', 'money', true), C('ackLabel', 'Status'), C('openIssue', 'Open issue')];
      rows = (await views(base)).filter((r) => r.ackStatus === 'PENDING' || r.ackStatus === 'NOT_RECEIVED'); break;
    case 'CONFIRMED':
      columns = [C('tradeInId', 'Order reference'), C('ackDate', 'Confirmed'), C('vendorName', 'Vendor'), C('branchName', 'Branch'), C('customerName', 'Customer'),
        C('customerPhone', 'Registered mobile'), C('payoutMethodLabel', 'Method'), C('payoutReference', 'Payout reference'), C('approvedValue', 'Amount (QAR)', 'money', true), C('settlementLabel', 'Settlement')];
      rows = await views({ ...base, ackStatus: 'CONFIRMED' }); break;
    case 'ISSUES': {
      columns = [C('issueId', 'Issue'), C('reportedDate', 'Reported'), C('tradeInId', 'Order reference'), C('vendorName', 'Vendor'), C('branchName', 'Branch'), C('customerName', 'Customer'),
        C('customerPhone', 'Registered mobile'), C('methodLabel', 'Method'), C('reference', 'Payout reference'), C('amount', 'Amount (QAR)', 'money', true), C('reportedText', 'Customer comment'),
        C('status', 'Status'), C('resolution', 'Resolution'), C('resolutionNote', 'Resolution note'), C('resolvedBy', 'Resolved by'), C('resolvedDate', 'Resolved')];
      const { listIssues } = await import('./payouts.js');
      const all = (await listIssues(ctx, { vendorId: p.vendorId })).issues;
      const from = parseDayStart(range.from); const to = parseDayEnd(range.to);
      const ids = new Set((await ctx.db.query<{ id: string; reported_at: Date }>('select id, reported_at from public.payout_issues')).rows
        .filter((x) => (!from || x.reported_at >= from) && (!to || x.reported_at <= to)).map((x) => x.id));
      rows = all.filter((x) => ids.has(x.issueId) && (!trim(p.branchId) || x.branchId === trim(p.branchId))); break;
    }
    case 'REDEMPTIONS': {
      columns = [C('payoutReference', 'Voucher number'), C('tradeInId', 'Order reference'), C('issuedDate', 'Issued'), C('expires', 'Expires'), C('customerName', 'Customer'),
        C('customerPhone', 'Registered mobile'), C('approvedValue', 'Value (QAR)', 'money', true), C('redemption', 'Redemption status'), C('redeemedDate', 'Redeemed'),
        C('redeemedBranch', 'Redeemed at branch'), C('redeemedBy', 'Redeemed by'), C('redemptionReference', 'Transaction reference')];
      const raw = (await loadOrders(ctx, { ...base, payoutMethod: 'QM_VOUCHER' })).filter((r) => r.vc_id);
      const L = new Lookups(ctx.db);
      for (const r of raw) {
        const v = orderView(ctx, r);
        const expired = !!r.vc_expires_at && new Date(r.vc_expires_at).getTime() < Date.now();
        rows.push({ ...v, expires: fmtDate(r.vc_expires_at), redemption: r.vc_redemption_status === 'REDEEMED' ? 'Redeemed' : expired ? 'Expired' : 'Not redeemed',
          redeemedDate: fmtDateTime(r.vc_redeemed_at), redeemedBranch: (await L.branch(r.vc_redeemed_branch_id))?.name ?? '', redeemedBy: r.vc_redeemed_by ?? '', redemptionReference: r.vc_redemption_reference ?? '' });
      }
      break;
    }
    case 'OUTSTANDING':
      columns = [C('tradeInId', 'Order reference'), C('vendorName', 'Vendor'), C('branchName', 'Branch'), C('payoutReference', 'Payout reference'), C('issuedDate', 'Issued'),
        C('ackDate', 'Customer confirmed'), C('approvedValue', 'Approved (QAR)', 'money', true), C('settlementAmount', 'Settlement amount (QAR)', 'money', true),
        C('settlementLabel', 'Status'), C('paymentReference', 'Payment reference'), C('paymentDate', 'Payment date')];
      rows = (await views({ ...base, from: undefined, to: undefined })).filter((r) => r.settlementStatus === 'ELIGIBLE' || r.settlementStatus === 'PAID'); break;
    case 'MONTHLY_SETTLEMENT': {
      columns = [C('period', 'Settlement period'), C('vendorName', 'Vendor'), C('branchName', 'Branch'), C('tradeInId', 'Trade-in reference'), C('approvedValue', 'Approved amount (QAR)', 'money', true),
        C('issuedDate', 'Issuance date'), C('externalReference', 'External Carrefour reference'), C('ackDate', 'Customer acknowledgment date'),
        C('settlementAmount', 'Settlement amount (QAR)', 'money', true), C('paymentReference', 'Payment reference'), C('paymentDate', 'Payment date'),
        C('outstanding', 'Outstanding balance (QAR)', 'money', true), C('vendorConfirmedDate', 'Vendor confirmation'), C('settlementLabel', 'Settlement status')];
      const raw = (await loadOrders(ctx, { ...base, dateField: 'acknowledged' })).filter((r) => r.vc_id && r.settlement_mode === 'VENDOR_PAYMENT' && ['CONFIRMED', 'NOT_REQUIRED'].includes(r.customer_ack_status));
      // Lines that needed no acknowledgment (earlier partner vouchers) are dated by their issue date.
      const legacy = (await loadOrders(ctx, { ...base, dateField: 'issued', ackStatus: 'NOT_REQUIRED' })).filter((r) => r.vc_id && r.settlement_mode === 'VENDOR_PAYMENT');
      const seen = new Set<string>();
      for (const r of [...raw, ...legacy]) {
        if (seen.has(r.id)) continue; seen.add(r.id);
        const v = orderView(ctx, r);
        const when = r.customer_ack_at ?? r.vc_issued_at;
        const paid = v.settlementStatus === 'PAID' || v.settlementStatus === 'COMPLETED';
        rows.push({ ...v, period: when ? businessDate(new Date(when)).slice(0, 7) : '', outstanding: paid ? 0 : v.settlementAmount });
      }
      rows.sort((a, b) => String(a.period).localeCompare(String(b.period)) || String(a.tradeInId).localeCompare(String(b.tradeInId)));
      break;
    }
    case 'COMPLETED_SETTLEMENTS': {
      columns = [C('paymentId', 'Settlement reference'), C('vendorName', 'Vendor'), C('count', 'Trade-ins', 'number', true), C('total', 'Amount (QAR)', 'money', true),
        C('paymentReference', 'Payment reference'), C('paidDate', 'Paid'), C('paidBy', 'Paid by'), C('confirmedBy', 'Vendor confirmed by'), C('confirmedDate', 'Vendor confirmed')];
      const from = parseDayStart(range.from); const to = parseDayEnd(range.to);
      const vend = ctx.p.isPlatform ? (trim(p.vendorId) || null) : ctx.p.vendorId;
      const r = (await ctx.db.query<{ id: string; vendor_id: string; trade_in_count: number; settlement_total: string; payment_reference: string | null; paid_at: Date | null; paid_by: string | null; vendor_confirmed_by: string | null; vendor_confirmed_at: Date | null; closed_at: Date | null }>(
        `select * from public.settlements where kind = 'VENDOR_PAYMENT' and status = 'CLOSED' and ($1::text is null or vendor_id = $1)
           and ($2::timestamptz is null or closed_at >= $2) and ($3::timestamptz is null or closed_at <= $3) order by closed_at desc`, [vend, from, to])).rows;
      const L = new Lookups(ctx.db);
      for (const s of r) rows.push({ paymentId: s.id, vendorName: (await L.vendor(s.vendor_id))?.name ?? '', count: s.trade_in_count, total: m(s.settlement_total),
        paymentReference: s.payment_reference ?? '', paidDate: fmtDateTime(s.paid_at), paidBy: s.paid_by ?? '', confirmedBy: s.vendor_confirmed_by ?? '', confirmedDate: fmtDateTime(s.vendor_confirmed_at) });
      if (ctx.p.branchId) rows = [];
      break;
    }
    case 'BRANCH_PERFORMANCE':
    case 'DEVICE_PERFORMANCE': {
      const byBranch = key === 'BRANCH_PERFORMANCE';
      columns = byBranch
        ? [C('vendorName', 'Vendor'), C('name', 'Branch')]
        : [C('brand', 'Brand'), C('name', 'Model')];
      columns.push(C('orders', 'Orders', 'number', true), C('approved', 'Approved', 'number', true), C('issued', 'Payouts issued', 'number', true),
        C('confirmed', 'Customer confirmed', 'number', true), C('cancelled', 'Cancelled / declined', 'number', true),
        C('approvedValue', 'Approved value (QAR)', 'money', true), C('averageValue', 'Average value (QAR)', 'money'), C('conversion', 'Conversion', 'percent'));
      const all = await views(base);
      const groups = new Map<string, OrderView[]>();
      for (const r of all) {
        const k = byBranch ? `${r.vendorName}|${r.branchName}` : `${r.brand}|${r.model}`;
        groups.set(k, [...(groups.get(k) ?? []), r]);
      }
      for (const [k, list] of groups) {
        const [a, b] = k.split('|');
        const approvedList = list.filter((x) => x.approvalStatus === 'Approved');
        const valueCents = approvedList.reduce((s, x) => s + (toCentsOrNull(x.approvedValue) ?? 0), 0);
        const issued = list.filter((x) => x.issuanceStatus === 'ISSUED').length;
        rows.push({
          vendorName: a, brand: a, name: b, orders: list.length, approved: approvedList.length, issued,
          confirmed: list.filter((x) => x.ackStatus === 'CONFIRMED').length,
          cancelled: list.filter((x) => ['CANCELLED', 'CUSTOMER_DECLINED', 'DEVICE_RETURNED'].includes(x.status) || (x.status === 'CLOSED' && !x.payoutReference)).length,
          approvedValue: centsToNumber(valueCents), averageValue: approvedList.length ? centsToNumber(Math.round(valueCents / approvedList.length)) : 0,
          conversion: list.length ? Math.round((issued / list.length) * 1000) / 10 : 0,
        });
      }
      rows.sort((x, y) => Number(y.orders) - Number(x.orders));
      break;
    }
    default: throw fail('Choose a report.');
  }
  const out = rows.slice(0, 20000).map((r) => {
    const o: Record<string, unknown> = {};
    for (const c of columns) o[c.key] = r[c.key] ?? (c.type === 'money' || c.type === 'number' ? 0 : '');
    return o;
  });
  return { key, data: { title: def.title, subtitle: `${out.length} row(s)`, filters, columns, rows: out, totals: computeTotals(columns, out) } };
}

/** reports.run: rows, columns, totals and the filter summary for screen, print and PDF. */
export async function reportRun(ctx: Ctx, p: OrderFilters & { report?: string; period?: string }) {
  const { key, data } = await runReport(ctx, p);
  return {
    ok: true, report: key, ...data, currency: CURRENCY,
    catalogue: Object.entries(REPORTS).map(([k, v]) => ({ id: k, title: v.title })),
  };
}

/** reports.export: XLSX or CSV of the same report. */
export async function reportExport(ctx: Ctx, p: OrderFilters & { report?: string; period?: string; format?: string }) {
  const { key, data } = await runReport(ctx, p);
  return fileReply(ctx, data, p.format ?? 'xlsx', key.toLowerCase().replace(/_/g, '-'), { report: key });
}

export type { TradeInRow };
