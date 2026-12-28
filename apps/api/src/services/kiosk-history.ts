/**
 * kiosk.history (Shabeer's request 2026-12-22): the staff search by the customer's mobile number or by a device's IMEI /
 * serial number and see everything on it — trade-ins, screen protection (with the plan) and repairs — at every counter
 * of their partner, newest first. Read-only; each search is audited.
 */
import { ACTIONS, CURRENCY, CUSTOMER_STATUS_TEXT, COUNTER_ROLES, type TradeInStatus } from '../../../../packages/domain/src/constants.js';
import { centsToNumber, toCentsOrNull } from '../../../../packages/shared/src/money.js';
import { fail, forbidden } from '../../../../packages/shared/src/errors.js';
import { formatPhone, normalizePhone, statusLabel, trim } from '../../../../packages/shared/src/text.js';
import { fmtDateTime } from '../../../../packages/shared/src/time.js';
import type { Ctx } from '../context.js';
import { audit } from '../lib/audit.js';

const ORDER_STATUS: Record<string, string> = {
  RECEIVED: 'Received — waiting for diagnosis', DIAGNOSED: 'Diagnosed — waiting for the customer', IN_PROGRESS: 'In repair', READY: 'Ready for collection',
  DELIVERED: 'Delivered', AWAITING_PAYMENT: 'Waiting for payment at the Carrefour POS', COMPLETED: 'Completed', CANCELLED: 'Cancelled',
};
const TRADE_IN_OPEN = ['PENDING_TECHNICIAN', 'INSPECTION_IN_PROGRESS', 'INSPECTION_COMPLETED'];

export interface HistoryRow {
  kind: 'TRADE_IN' | 'REPAIR' | 'SCREEN_PROTECTION'; kindLabel: string; ref: string; date: string; at: number;
  branchId: string; branchName: string; ownBranch: boolean; customerName: string; customerPhone: string; device: string; imei: string;
  status: string; statusLabel: string; amount: number | null; detail: string; resumable: boolean; online?: boolean;
}

/** What was typed: a Qatar mobile number, or an IMEI / serial number. */
export function historyQuery(raw: unknown): { phone: string } | { imei: string } {
  const q = trim(String(raw ?? ''));
  const digits = q.replace(/\D/g, '');
  const phone = normalizePhone(q);
  if (phone && digits.length <= 11) return { phone: phone.slice(-8) };
  const serial = q.replace(/[\s-]/g, '').toUpperCase();
  if (/^[0-9]{15}$/.test(serial) || /^[A-Z0-9]{6,30}$/.test(serial)) return { imei: serial };
  throw fail('Enter the customer\'s mobile number (8 digits) or the device\'s IMEI / serial number.');
}

export async function kioskHistory(ctx: Ctx, p: { query?: string }) {
  if (!COUNTER_ROLES.includes(ctx.p.role) || !ctx.p.vendorId || !ctx.p.branchId) throw forbidden();
  const vendorId = ctx.p.vendorId; const own = ctx.p.branchId;
  const q = historyQuery(p.query);
  const phone8 = 'phone' in q ? q.phone : null;
  const imei = 'imei' in q ? q.imei : null;

  const trades = (await ctx.db.query<{ id: string; branch_id: string; branch_name: string; customer_name: string; customer_phone: string; brand_snapshot: string | null;
    model_snapshot: string | null; storage_snapshot: string | null; imei: string | null; serial_number: string | null; status: string; grade_code: string | null;
    estimated_value: string | null; final_customer_value: string | null; created_at: Date; channel: string }>(
    `select t.id, t.branch_id, b.name as branch_name, t.customer_name, t.customer_phone, t.brand_snapshot, t.model_snapshot, t.storage_snapshot, t.imei,
            t.serial_number, t.status, t.grade_code, t.estimated_value, t.final_customer_value, t.created_at, t.channel
       from public.trade_ins t join public.branches b on b.id = t.branch_id
      where (t.vendor_id = $1 or (t.channel = 'ONLINE' and t.status = 'PENDING_TECHNICIAN'))
        and (($2::text is not null and right(regexp_replace(coalesce(t.customer_phone, ''), '\\D', '', 'g'), 8) = $2)
          or ($3::text is not null and (upper(t.imei) = $3 or upper(coalesce(t.serial_number, '')) = $3)))
      order by t.created_at desc limit 100`, [vendorId, phone8, imei])).rows;

  const orders = (await ctx.db.query<{ id: string; service: string; branch_id: string; branch_name: string; customer_name: string | null; customer_phone: string | null;
    device: string | null; imei: string | null; status: string; total: string | null; complaint: string | null; replacement: boolean | null; product: string | null;
    plan_used: number | null; plan_allowed: number | null; plan_expires: Date | null; created_at: Date }>(
    `select o.id, o.service, o.branch_id, b.name as branch_name, o.customer_name, o.customer_phone, o.device, o.imei, o.status, o.total, o.complaint,
            o.replacement, si.name as product, pl.replacements_used as plan_used, pl.replacements_allowed as plan_allowed, pl.expires_at as plan_expires, o.created_at
       from public.kiosk_orders o join public.branches b on b.id = o.branch_id
       left join public.kiosk_stock_items si on si.id = o.stock_item_id
       left join public.kiosk_protection_plans pl on pl.id = o.plan_id
      where o.vendor_id = $1
        and (($2::text is not null and right(regexp_replace(coalesce(o.customer_phone, ''), '\\D', '', 'g'), 8) = $2)
          or ($3::text is not null and upper(coalesce(o.imei, '')) = $3))
      order by o.created_at desc limit 200`, [vendorId, phone8, imei])).rows;

  const rows: HistoryRow[] = [
    ...trades.map((t): HistoryRow => {
      const value = toCentsOrNull(t.final_customer_value ?? t.estimated_value);
      return {
        kind: 'TRADE_IN', kindLabel: t.channel === 'ONLINE' ? 'Trade-in · online' : 'Trade-in', ref: t.id, date: fmtDateTime(t.created_at), at: t.created_at.getTime(),
        branchId: t.branch_id, branchName: t.branch_name, ownBranch: t.branch_id === own,
        customerName: t.customer_name ?? '', customerPhone: formatPhone(t.customer_phone), imei: t.imei ?? t.serial_number ?? '',
        device: [t.brand_snapshot, t.model_snapshot, t.storage_snapshot].filter(Boolean).join(' '),
        status: t.status, statusLabel: CUSTOMER_STATUS_TEXT[t.status as TradeInStatus]?.label ?? statusLabel(t.status), amount: value === null ? null : centsToNumber(value),
        detail: [t.channel === 'ONLINE' ? 'Ordered online' : '', t.grade_code ? `Grade ${t.grade_code}` : '', t.final_customer_value === null && value !== null ? 'estimate' : ''].filter(Boolean).join(' · '),
        resumable: t.channel === 'ONLINE' ? (t.branch_id === own ? ['PENDING_TECHNICIAN', 'INSPECTION_IN_PROGRESS'].includes(t.status) : t.status === 'PENDING_TECHNICIAN')
          : t.branch_id === own && TRADE_IN_OPEN.includes(t.status),
        online: t.channel === 'ONLINE',
      };
    }),
    ...orders.map((o): HistoryRow => {
      const repair = o.service === 'REPAIR';
      const plan = o.plan_allowed != null ? `Plan: ${o.plan_allowed - (o.plan_used ?? 0)} of ${o.plan_allowed} replacements left, until ${fmtDateTime(o.plan_expires).slice(0, 10)}` : '';
      return {
        kind: repair ? 'REPAIR' : 'SCREEN_PROTECTION', kindLabel: repair ? 'Repair' : o.replacement ? 'Screen protection · replacement' : 'Screen protection',
        ref: o.id, date: fmtDateTime(o.created_at), at: o.created_at.getTime(), branchId: o.branch_id, branchName: o.branch_name, ownBranch: o.branch_id === own,
        customerName: o.customer_name ?? '', customerPhone: formatPhone(o.customer_phone ?? ''), device: o.device ?? '', imei: o.imei ?? '',
        status: o.status, statusLabel: ORDER_STATUS[o.status] ?? statusLabel(o.status), amount: o.total === null ? null : centsToNumber(toCentsOrNull(o.total) ?? 0),
        detail: repair ? (o.complaint ?? '') : [o.product ?? '', plan].filter(Boolean).join(' · '), resumable: false,
      };
    }),
  ].sort((a, b) => b.at - a.at);

  await audit(ctx, ACTIONS.KIOSK_CUSTOMER_LOOKUP, 'HISTORY', phone8 ? 'PHONE' : 'IMEI',
    { vendorId, branchId: own, details: { by: phone8 ? 'phone' : 'imei', results: rows.length } });
  const counts = { TRADE_IN: 0, REPAIR: 0, SCREEN_PROTECTION: 0 };
  for (const r of rows) counts[r.kind]++;
  return { ok: true, currency: CURRENCY, by: phone8 ? 'phone' : 'imei', query: phone8 ? formatPhone(phone8) : imei, counts, rows };
}
