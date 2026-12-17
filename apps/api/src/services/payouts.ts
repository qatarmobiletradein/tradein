/**
 * Vendor payout methods, payout issuance, customer acknowledgment, reported
 * issues and Qatar Mobile voucher redemption (approved business update 2026-12-05).
 *
 *   Super Admin     enables/disables each method per vendor (audited); disabled = hidden + refused
 *   customer        chooses an enabled method when accepting the offer
 *   vendor          issues/confirms the payout once (one live record per trade-in, DB unique index)
 *   customer        confirms receipt (or reports "not received") from the actionable notification
 *   finance         a partner can be paid only for confirmed payouts; an INTERNAL vendor closes directly
 *   QM staff        verifies and redeems a QM voucher by its QR token, atomically, once
 *
 * Every change runs on locked rows in the request transaction and writes its audit row there.
 */
import { randomBytes } from 'node:crypto';
import { ACTIONS, CURRENCY, NOTIFY, STATUS } from '../../../../packages/domain/src/constants.js';
import {
  ACK_LABEL, PAYOUT_ACTIONS, PAYOUT_INFO, PAYOUT_METHODS, VERIFICATION_LABEL, ackText, isPayoutMethod, payoutWords,
  type AckStatus, type PayoutMethod,
} from '../../../../packages/domain/src/payout.js';
import { deny, loadTradeInScoped, isPlatformAdmin } from '../../../../packages/auth/src/authz.js';
import type { Queryable } from '../../../../packages/database/src/db.js';
import { fail, forbidden, notFound } from '../../../../packages/shared/src/errors.js';
import { centsToNumber, formatMoney, toCentsOrNull } from '../../../../packages/shared/src/money.js';
import { formatPhone, isBlank, maskPhone, statusLabel, trim, truthy } from '../../../../packages/shared/src/text.js';
import { addDays, fmtDate, fmtDateTime } from '../../../../packages/shared/src/time.js';
import type { Ctx } from '../context.js';
import { audit } from '../lib/audit.js';
import { isTestNumber } from '../lib/otp.js';
import { nextId } from '../lib/ids.js';
import { emit, notify } from '../lib/notify.js';
import { updateById } from './sql.js';
import { Lookups, atPlace, deviceLabel, m, placeOfTradeIn, type TradeInRow } from './views.js';
import { transition } from './tradeins.js';

const now = (): Date => new Date();
const who = (ctx: Ctx): string => `${ctx.p.name} (${ctx.p.principalId})`;
export const newToken = (): string => randomBytes(24).toString('base64url');

export type PayoutRow = TradeInRow & {
  payout_method: string | null; payout_selected_at: Date | null; payout_issued_at: Date | null;
  customer_ack_status: AckStatus; customer_ack_at: Date | null; verify_token: string | null;
};

export interface VoucherRecord {
  id: string; trade_in_id: string; customer_id: string | null; vendor_id: string; branch_id: string; voucher_number: string;
  customer_value: string; commission_value: string; total_settlement: string; currency: string; issued_by: string | null;
  issued_at: Date; status: 'ISSUED' | 'VOIDED'; voided_at: Date | null; void_reason: string | null; notes: string | null;
  payout_method: PayoutMethod; issuance_verification: string; customer_mobile: string | null; external_reference: string | null;
  remarks: string | null; issued_by_name: string | null; expires_at: Date | null; qr_token: string | null;
  redemption_status: 'NOT_APPLICABLE' | 'UNREDEEMED' | 'REDEEMED'; redeemed_at: Date | null; redeemed_by: string | null;
  redeemed_branch_id: string | null; redemption_reference: string | null; replaces_voucher_id: string | null;
}

/* ===================================================================== configuration */

interface MethodRow { vendor_id: string; method: PayoutMethod; enabled: boolean; display_order: number; validity_days: number | null; updated_by: string | null; updated_at: Date }

async function methodRows(db: Queryable, vendorId: string): Promise<MethodRow[]> {
  return (await db.query<MethodRow>(
    'select * from public.vendor_payout_methods where vendor_id = $1 order by display_order, method', [vendorId])).rows;
}

/** The methods a NEW selection may use. A vendor with nothing configured keeps the partner voucher. */
export async function enabledMethods(db: Queryable, vendorId: string): Promise<PayoutMethod[]> {
  const rows = await methodRows(db, vendorId);
  if (!rows.length) return ['PARTNER_VOUCHER'];
  return rows.filter((r) => r.enabled).map((r) => r.method);
}

export async function vendorSettlementMode(db: Queryable, vendorId: string): Promise<'VENDOR_PAYMENT' | 'INTERNAL'> {
  const r = await db.query<{ settlement_mode: 'VENDOR_PAYMENT' | 'INTERNAL' }>('select settlement_mode from public.vendors where id = $1', [vendorId]);
  return r.rows[0]?.settlement_mode ?? 'VENDOR_PAYMENT';
}

function methodView(method: PayoutMethod, row?: MethodRow) {
  const i = PAYOUT_INFO[method];
  return {
    method, label: i.label, labelAr: i.labelAr, hint: i.hint, hintAr: i.hintAr, enabled: row ? row.enabled : false,
    configured: !!row, displayOrder: row?.display_order ?? 99, validityDays: row?.validity_days ?? null,
    verification: i.verification, verificationLabel: VERIFICATION_LABEL[i.verification], requiresAck: i.requiresAck,
    updatedBy: row?.updated_by ?? '', updatedDate: fmtDateTime(row?.updated_at ?? null),
  };
}

/** admin.payoutConfig: every vendor with its methods and settlement mode. */
export async function payoutConfig(ctx: Ctx) {
  const vendors = (await ctx.db.query<{ id: string; name: string; code: string; status: string; settlement_mode: string }>(
    'select id, name, code, status, settlement_mode from public.vendors order by name')).rows;
  const out = [];
  for (const v of vendors) {
    const rows = await methodRows(ctx.db, v.id);
    const methods = PAYOUT_METHODS.filter((mth) => mth !== 'PARTNER_VOUCHER' || rows.some((r) => r.method === mth) || !rows.length)
      .map((mth) => methodView(mth, rows.find((r) => r.method === mth)));
    out.push({
      vendorId: v.id, name: v.name, code: v.code, status: v.status, settlementMode: v.settlement_mode,
      usesDefault: !rows.length, methods, enabled: (await enabledMethods(ctx.db, v.id)),
    });
  }
  return { ok: true, vendors: out, canEdit: ctx.p.role === 'SUPER_ADMIN' };
}

/** admin.savePayoutMethod (SUPER_ADMIN): enable/disable one method of one vendor, audited. Existing payouts are untouched. */
export async function savePayoutMethod(ctx: Ctx, p: { vendorId: string; method: string; enabled?: unknown; validityDays?: unknown; displayOrder?: unknown; reason?: string }) {
  if (ctx.p.role !== 'SUPER_ADMIN') { deny(ctx, 'payout.config', ctx.p.role); throw forbidden('Only the Super Admin can change payout methods.'); }
  const vendorId = trim(p.vendorId);
  const method = trim(p.method).toUpperCase();
  if (!isPayoutMethod(method)) throw fail('That is not a payout method.');
  const v = (await ctx.db.query<{ id: string; name: string }>('select id, name from public.vendors where id = $1 for update', [vendorId])).rows[0];
  if (!v) throw notFound('Vendor not found.');
  const before = (await ctx.db.query<MethodRow>('select * from public.vendor_payout_methods where vendor_id = $1 and method = $2 for update', [vendorId, method])).rows[0];
  const enabled = p.enabled === undefined ? (before?.enabled ?? true) : truthy(p.enabled);
  let validity: number | null = before?.validity_days ?? (method === 'QM_VOUCHER' ? 365 : null);
  if (p.validityDays !== undefined && p.validityDays !== null && trim(p.validityDays) !== '') {
    const n = Number(p.validityDays);
    if (!Number.isInteger(n) || n < 1 || n > 3650) throw fail('Validity must be between 1 and 3650 days.');
    validity = n;
  } else if (p.validityDays === '' || p.validityDays === null) validity = null;
  const order = p.displayOrder !== undefined && trim(p.displayOrder) !== '' ? Math.max(0, Math.min(99, Number(p.displayOrder) || 0))
    : (before?.display_order ?? PAYOUT_METHODS.indexOf(method) + 1);
  await ctx.db.query(
    `insert into public.vendor_payout_methods (vendor_id, method, enabled, display_order, validity_days, updated_by, updated_at)
     values ($1,$2,$3,$4,$5,$6, now())
     on conflict (vendor_id, method) do update set enabled = excluded.enabled, display_order = excluded.display_order,
       validity_days = excluded.validity_days, updated_by = excluded.updated_by, updated_at = now()`,
    [vendorId, method, enabled, order, validity, who(ctx)]);
  const after = await enabledMethods(ctx.db, vendorId);
  if (!after.length) throw fail(`${v.name} would have no payout method left. Enable another method first.`);
  await audit(ctx, PAYOUT_ACTIONS.METHOD_CONFIG_CHANGED, 'VENDOR', vendorId, {
    vendorId,
    oldValue: before ? { method, enabled: before.enabled, validityDays: before.validity_days, displayOrder: before.display_order } : { method, configured: false },
    newValue: { method, enabled, validityDays: validity, displayOrder: order },
    details: { reason: trim(p.reason), enabledMethods: after },
  });
  return {
    ok: true, vendorId, method, enabled, enabledMethods: after,
    message: `${PAYOUT_INFO[method].label} ${enabled ? 'enabled' : 'disabled'} for ${v.name}. Existing transactions are unchanged.`,
  };
}

/** admin.saveSettlementMode (SUPER_ADMIN): VENDOR_PAYMENT (accountant pays the partner) or INTERNAL (no intercompany payment). */
export async function saveSettlementMode(ctx: Ctx, p: { vendorId: string; settlementMode: string; reason?: string }) {
  if (ctx.p.role !== 'SUPER_ADMIN') { deny(ctx, 'payout.settlementMode', ctx.p.role); throw forbidden('Only the Super Admin can change this.'); }
  const mode = trim(p.settlementMode).toUpperCase();
  if (mode !== 'VENDOR_PAYMENT' && mode !== 'INTERNAL') throw fail('Choose partner payment or internal.');
  const v = (await ctx.db.query<{ id: string; name: string; settlement_mode: string }>('select id, name, settlement_mode from public.vendors where id = $1 for update', [trim(p.vendorId)])).rows[0];
  if (!v) throw notFound('Vendor not found.');
  if (v.settlement_mode === mode) return { ok: true, unchanged: true, message: 'Nothing changed.' };
  await updateById(ctx.db, 'vendors', v.id, { settlement_mode: mode });
  await audit(ctx, PAYOUT_ACTIONS.SETTLEMENT_MODE_CHANGED, 'VENDOR', v.id, { vendorId: v.id, oldValue: v.settlement_mode, newValue: mode, details: { reason: trim(p.reason) } });
  return { ok: true, message: `${v.name}: ${mode === 'INTERNAL' ? 'internal accounting (no partner payment)' : 'paid by the accountant'}.` };
}

/** customer.payoutMethods: the enabled methods for the vendor of the customer's trade-in (disabled ones are never listed). */
export async function customerPayoutMethods(ctx: Ctx, p: { tradeInId: string }) {
  const t = await loadTradeInScoped<PayoutRow>(ctx, p.tradeInId);
  const methods = (await enabledMethods(ctx.db, t.vendor_id)).filter((x) => x !== 'PARTNER_VOUCHER');
  return {
    ok: true, tradeInId: t.id, selected: t.payout_method ?? '', mobile: formatPhone(t.customer_phone),
    methods: methods.map((x) => ({ method: x, label: PAYOUT_INFO[x].label, labelAr: PAYOUT_INFO[x].labelAr, hint: PAYOUT_INFO[x].hint, hintAr: PAYOUT_INFO[x].hintAr })),
  };
}

/**
 * Called from customer.acceptOffer: a method must be one the vendor has ENABLED now. With exactly one
 * enabled method it is chosen for the customer; with none configured the partner voucher applies.
 */
export async function selectPayoutMethod(ctx: Ctx, t: PayoutRow, requested: unknown): Promise<PayoutMethod> {
  const allowed = await enabledMethods(ctx.db, t.vendor_id);
  const want = trim(requested).toUpperCase();
  let chosen: PayoutMethod | null = null;
  if (want) {
    if (!isPayoutMethod(want) || !allowed.includes(want)) {
      ctx.denials.push({
        what: t.id, detail: want, action: PAYOUT_ACTIONS.METHOD_REFUSED, objectType: 'TRADEIN', vendorId: t.vendor_id, branchId: t.branch_id,
        details: { requested: want, allowed },
      });
      throw fail('That payout method is not available. Please choose one of the options shown.');
    }
    chosen = want;
  } else if (allowed.length === 1) {
    chosen = allowed[0]!;
  } else if (allowed.includes('PARTNER_VOUCHER') && allowed.length === 1) {
    chosen = 'PARTNER_VOUCHER';
  }
  if (!chosen) throw fail('Choose how you would like to receive the trade-in value.', { needsPayoutMethod: true });
  return chosen;
}

/* ===================================================================== issuance */

export interface IssueOptions {
  payoutMethod?: string; externalReference?: string; remarks?: string; notes?: string; cashHandedOver?: unknown;
}

/**
 * Decide and validate the method for an issuance. The customer's selection stands even if the method was
 * disabled afterwards (an existing transaction); a vendor employee may choose another ENABLED method.
 */
export async function resolveIssueMethod(ctx: Ctx, t: PayoutRow, o: IssueOptions): Promise<PayoutMethod> {
  const allowed = await enabledMethods(ctx.db, t.vendor_id);
  const want = trim(o.payoutMethod).toUpperCase();
  let method: PayoutMethod;
  if (want) {
    if (!isPayoutMethod(want)) throw fail('That is not a payout method.');
    if (want !== t.payout_method && !allowed.includes(want)) throw fail(`${PAYOUT_INFO[want].label} is not enabled for this vendor.`);
    method = want;
  } else if (t.payout_method && isPayoutMethod(t.payout_method)) {
    method = t.payout_method;
  } else if (allowed.length === 1) {
    method = allowed[0]!;
  } else {
    throw fail('Choose the payout method being issued.', { needsPayoutMethod: true, allowed });
  }
  const info = PAYOUT_INFO[method];
  // Carrefour's manual credit/voucher is confirmed by Carrefour's own employee, never by somebody else on its behalf.
  if (info.vendorEmployeeOnly && (ctx.p.isPlatform || ctx.p.vendorId !== t.vendor_id)) {
    deny(ctx, 'payout.vendorEmployeeOnly', t.id);
    throw forbidden(`Only a ${await vendorNameOf(ctx.db, t.vendor_id)} employee can confirm this ${info.label.toLowerCase()}.`);
  }
  if (method === 'CASH' && !truthy(o.cashHandedOver)) throw fail('Confirm that the approved amount has been handed to the customer in cash.');
  return method;
}

async function vendorNameOf(db: Queryable, vendorId: string): Promise<string> {
  return (await db.query<{ name: string }>('select name from public.vendors where id = $1', [vendorId])).rows[0]?.name ?? 'vendor';
}

/** Columns for the payout row, by method. */
export async function payoutColumns(ctx: Ctx, t: PayoutRow, method: PayoutMethod, o: IssueOptions) {
  const info = PAYOUT_INFO[method];
  const cols: Record<string, unknown> = {
    payout_method: method, issuance_verification: info.verification, customer_mobile: t.customer_phone ?? null,
    external_reference: trim(o.externalReference).slice(0, 120) || null, remarks: trim(o.remarks).slice(0, 1000) || null,
    issued_by_name: ctx.p.name || null, redemption_status: 'NOT_APPLICABLE',
  };
  if (method === 'QM_VOUCHER') {
    const row = (await ctx.db.query<{ validity_days: number | null }>(
      'select validity_days from public.vendor_payout_methods where vendor_id = $1 and method = $2', [t.vendor_id, method])).rows[0];
    cols.qr_token = newToken();
    cols.redemption_status = 'UNREDEEMED';
    cols.expires_at = row?.validity_days ? addDays(now(), row.validity_days) : null;
  }
  return cols;
}

/** After the payout record exists: trade-in fields, the customer's actionable notification, audit. */
export async function afterPayoutIssued(ctx: Ctx, t: PayoutRow, v: VoucherRecord) {
  const info = PAYOUT_INFO[v.payout_method];
  const ack: AckStatus = info.requiresAck ? 'PENDING' : 'NOT_REQUIRED';
  await updateById(ctx.db, 'trade_ins', t.id, {
    payout_method: v.payout_method, payout_issued_at: v.issued_at, customer_ack_status: ack, customer_ack_at: null,
  });
  await audit(ctx, PAYOUT_ACTIONS.ISSUED, 'TRADEIN', t.id, {
    vendorId: t.vendor_id, branchId: t.branch_id, newValue: { method: v.payout_method, number: v.voucher_number, amount: m(v.customer_value) },
    details: {
      voucherId: v.id, verification: v.issuance_verification, externalReference: v.external_reference ?? '', remarks: v.remarks ?? '',
      customerMobile: maskPhone(v.customer_mobile), employeeId: ctx.p.principalId, employeeName: ctx.p.name,
    },
  });
  // A kiosk trade-in (2026-12-17): the customer is at the counter with the printed receipt and the partner has not
  // credited yet, so no "credit added" message goes out; the acknowledgement stays pending until the partner's
  // confirmation is recorded.
  if ((t as { channel?: string }).channel === 'KIOSK') return;
  if (info.requiresAck) await sendAckNotification(ctx, t, v);
  else await emit.voucherIssued(ctx.db, t.id, t.customer_id, v.voucher_number, toCentsOrNull(v.customer_value) ?? 0);
}

function payloadFor(t: PayoutRow, v: VoucherRecord, vendorName: string, branchName: string) {
  const info = PAYOUT_INFO[v.payout_method];
  const amount = m(v.customer_value);
  const p: Record<string, unknown> = {
    tradeInId: t.id, voucherId: v.id, amount, currency: v.currency?.trim() || CURRENCY, method: v.payout_method,
    methodLabel: info.label, methodLabelAr: info.labelAr, mobile: formatPhone(v.customer_mobile ?? t.customer_phone),
    issuedDate: fmtDateTime(v.issued_at), reference: v.voucher_number, vendor: vendorName, branch: branchName,
    ackText: ackText(formatMoney(toCentsOrNull(v.customer_value) ?? 0), v.currency?.trim() || CURRENCY),
  };
  if (v.payout_method === 'QM_VOUCHER') {
    p.voucherNumber = v.voucher_number; p.expiresDate = fmtDate(v.expires_at); p.canViewVoucher = true;
  }
  if (v.payout_method === 'CASH') p.receiptNumber = v.voucher_number;
  if (info.mobileIsAccount) {
    p.externalReference = v.external_reference ?? '';
    p.instructions = v.payout_method === 'CARREFOUR_CLUB_CREDIT'
      ? `Check your Carrefour app: the credit was added to the Carrefour MY CLUB account of your registered mobile number ${formatPhone(v.customer_mobile ?? t.customer_phone)}.`
      : `Your Carrefour voucher was issued against your registered mobile number ${formatPhone(v.customer_mobile ?? t.customer_phone)}.`;
    p.instructionsAr = v.payout_method === 'CARREFOUR_CLUB_CREDIT'
      ? 'يرجى التحقق من تطبيق كارفور: تمت إضافة الرصيد إلى حساب كارفور ماي كلوب المرتبط برقم جوالك المسجل.'
      : 'تم إصدار قسيمة كارفور على رقم جوالك المسجل.';
  }
  return p;
}

export async function sendAckNotification(ctx: Ctx, t: PayoutRow, v: VoucherRecord, reminder = false) {
  // Only the newest request is actionable.
  await ctx.db.query(
    `update public.notifications set action_state = 'SUPERSEDED', action_updated_at = now()
      where action_type = 'PAYOUT_ACK' and entity_id = $1 and action_state in ('PENDING','NOT_RECEIVED')`, [t.id]);
  const L = new Lookups(ctx.db);
  const payload = payloadFor(t, v, (await L.vendor(t.vendor_id))?.name ?? '', (await L.branch(t.branch_id))?.name ?? '');
  const info = PAYOUT_INFO[v.payout_method];
  const ccy = v.currency?.trim() || CURRENCY;
  const figure = formatMoney(toCentsOrNull(v.customer_value) ?? 0);
  const amount = `${figure} ${ccy}`;
  const words = payoutWords(v.payout_method, amount, `${figure} ${ccy === 'QAR' ? 'ر.ق' : ccy}`, ctx.deps.config.CUSTOMER_PORTAL_URL, reminder);
  const title = reminder ? `Please confirm your trade-in value: ${amount}` : words.title;
  // Partner-paid (Carrefour): no internal number in the customer's words — Carrefour's own reference, if any.
  const message = info.mobileIsAccount
    ? `${t.id} · ${info.label}${v.external_reference ? ' · ' + v.external_reference : ''}. Please confirm that you received it.`
    : `${t.id} · ${info.label} · ${v.voucher_number}. Please confirm that you received it.`;
  payload.titleAr = words.titleAr; payload.note = words.note; payload.noteAr = words.noteAr;
  payload.partnerPaid = !!info.mobileIsAccount;
  queueCustomerSms(ctx, v.customer_mobile ?? t.customer_phone, words.sms);
  const id = await nextId(ctx.db, 'NTF');
  await ctx.db.query(
    `insert into public.notifications (id, audience_type, audience_id, kind, title, message, entity_type, entity_id, created_by,
                                       action_type, action_state, action_payload, action_updated_at)
     values ($1,'CUSTOMER',$2,$3,$4,$5,'TRADEIN',$6,$7,'PAYOUT_ACK','PENDING',$8, now())`,
    [id, t.customer_id, NOTIFY.VOUCHER_READY, title, message, t.id, ctx.p.principalId || 'system', JSON.stringify(payload)]);
  return id;
}

/**
 * Text the customer, after commit, that the payout was issued and needs their confirmation. Only when a
 * real SMS provider is configured, and never to a test number (non-production numbers whose codes are
 * shown on screen — no real message goes to them). A failure is logged, never shown: the in-app
 * notification is the record; the SMS only brings the customer to it.
 */
function queueCustomerSms(ctx: Ctx, phone: string | null | undefined, text: string): void {
  const to = trim(phone);
  const sms = ctx.deps.sms;
  if (!ctx.afterCommit || !to || sms.name === 'none' || !sms.configured() || isTestNumber(ctx.deps.config, to)) return;
  const tradeIn = ctx.rawParams?.tradeInId;
  ctx.afterCommit.push(async () => {
    const r = await sms.sendText(to, text);
    ctx.deps.log.info({ action: ctx.action, tradeInId: tradeIn, to: maskPhone(to), ok: r.ok, status: r.status }, 'customer payout sms');
  });
}

/* ===================================================================== customer acknowledgment */

async function liveVoucher(db: Queryable, t: PayoutRow, lock = false): Promise<VoucherRecord | null> {
  if (!t.voucher_id) return null;
  return (await db.query<VoucherRecord>(`select * from public.vouchers where id = $1 and status = 'ISSUED'${lock ? ' for update' : ''}`, [t.voucher_id])).rows[0] ?? null;
}

async function ackNotificationFor(ctx: Ctx, tradeInId: string, notificationId: unknown) {
  const nid = trim(notificationId);
  const r = await ctx.db.query<{ id: string; action_state: string }>(
    `select id, action_state from public.notifications
      where action_type = 'PAYOUT_ACK' and entity_id = $1 and audience_type = 'CUSTOMER' and audience_id = $2
        and ($3::text = '' or id = $3) order by created_at desc, id desc limit 1 for update`,
    [tradeInId, ctx.p.principalId, nid]);
  return r.rows[0] ?? null;
}

function requireOwnCustomer(ctx: Ctx, t: PayoutRow): void {
  if (ctx.p.principalType !== 'CUSTOMER' || t.customer_id !== ctx.p.principalId) {
    deny(ctx, 'payout.ack.notOwner', t.id);
    throw notFound('Trade-in not found.');
  }
}

/** customer.confirmReceipt: the authenticated owner confirms the full value; the trade-in is complete for the customer. */
export async function confirmReceipt(ctx: Ctx, p: { tradeInId: string; notificationId?: string; confirm?: unknown }) {
  const t = await loadTradeInScoped<PayoutRow>(ctx, p.tradeInId, { lock: true });
  requireOwnCustomer(ctx, t);
  if (t.customer_ack_status === 'CONFIRMED') {
    return { ok: true, tradeInId: t.id, alreadyConfirmed: true, status: 'CONFIRMED', message: 'Trade-In Completed.' };
  }
  if (t.customer_ack_status !== 'PENDING') {
    throw fail(t.customer_ack_status === 'NOT_RECEIVED'
      ? 'You reported this as not received. We will contact you, and ask you to confirm once it is sorted out.'
      : 'There is nothing to confirm on this trade-in yet.');
  }
  if (!truthy(p.confirm)) throw fail('Tick the confirmation to continue.');
  const v = await liveVoucher(ctx.db, t, true);
  if (!v) throw fail('There is nothing to confirm on this trade-in yet.');
  const n = await ackNotificationFor(ctx, t.id, p.notificationId);
  if (p.notificationId && (!n || n.action_state !== 'PENDING')) throw fail('This notification is no longer waiting for your answer.');
  const amountText = formatMoney(toCentsOrNull(v.customer_value) ?? 0);
  const text = ackText(amountText, v.currency?.trim() || CURRENCY);
  await ctx.db.query(
    `insert into public.payout_acknowledgments (trade_in_id, voucher_id, customer_id, response, amount, currency, acknowledgment_text, notification_id, request_id)
     values ($1,$2,$3,'CONFIRMED',$4,$5,$6,$7,$8)`,
    [t.id, v.id, ctx.p.principalId, v.customer_value, v.currency?.trim() || CURRENCY, text, n?.id ?? null, ctx.meta.requestId]);
  const at = now();
  await updateById(ctx.db, 'trade_ins', t.id, { customer_ack_status: 'CONFIRMED', customer_ack_at: at });
  if (n) {
    await ctx.db.query(`update public.notifications set action_state = 'CONFIRMED', action_updated_at = now(), title = 'Trade-In Completed' where id = $1`, [n.id]);
  }
  await audit(ctx, PAYOUT_ACTIONS.CUSTOMER_CONFIRMED, 'TRADEIN', t.id, {
    vendorId: t.vendor_id, branchId: t.branch_id, oldValue: 'PENDING', newValue: 'CONFIRMED',
    details: { customerId: ctx.p.principalId, voucherId: v.id, amount: m(v.customer_value), text, notificationId: n?.id ?? '' },
  });
  const value = toCentsOrNull(v.customer_value) ?? 0;
  await notify(ctx.db, { audienceType: 'VENDOR', audienceId: t.vendor_id, branchId: t.branch_id, kind: NOTIFY.VOUCHER_READY,
    title: `Customer confirmed receipt: ${t.id}`, message: `${PAYOUT_INFO[v.payout_method].label} ${v.voucher_number} — ${formatMoney(value)} ${CURRENCY}.`,
    entityType: 'TRADEIN', entityId: t.id });
  const fresh = { ...t, customer_ack_status: 'CONFIRMED' as const, customer_ack_at: at };
  if ((await vendorSettlementMode(ctx.db, t.vendor_id)) === 'INTERNAL') {
    if (t.status === STATUS.READY_FOR_COLLECTION) {
      await transition(ctx, fresh, 'CLOSED', { closed_at: at }, PAYOUT_ACTIONS.INTERNAL_CLOSED,
        { outcome: 'customer confirmed receipt; internal vendor (no partner payment)' });
    }
  } else if (t.status === STATUS.READY_FOR_COLLECTION && !t.settlement_id) {
    await emit.paymentDue(ctx.db, t.id, t.vendor_id, v.voucher_number, toCentsOrNull(t.total_settlement) ?? value);
  }
  return { ok: true, tradeInId: t.id, status: 'CONFIRMED', amount: centsToNumber(value), acknowledgmentText: text, message: 'Trade-In Completed.' };
}

/** customer.reportNotReceived: the transaction stays open; the vendor and Qatar Mobile management are told. */
export async function reportNotReceived(ctx: Ctx, p: { tradeInId: string; notificationId?: string; details?: string }) {
  const t = await loadTradeInScoped<PayoutRow>(ctx, p.tradeInId, { lock: true });
  requireOwnCustomer(ctx, t);
  const open = (await ctx.db.query<{ id: string }>(`select id from public.payout_issues where trade_in_id = $1 and status = 'OPEN'`, [t.id])).rows[0];
  if (t.customer_ack_status === 'NOT_RECEIVED' && open) {
    return { ok: true, tradeInId: t.id, issueId: open.id, alreadyReported: true, message: 'Already reported. We will contact you.' };
  }
  if (t.customer_ack_status !== 'PENDING') throw fail(t.customer_ack_status === 'CONFIRMED' ? 'You have already confirmed receipt.' : 'There is nothing to report on this trade-in yet.');
  const v = await liveVoucher(ctx.db, t, true);
  if (!v) throw fail('There is nothing to report on this trade-in yet.');
  const n = await ackNotificationFor(ctx, t.id, p.notificationId);
  if (p.notificationId && (!n || n.action_state !== 'PENDING')) throw fail('This notification is no longer waiting for your answer.');
  const details = trim(p.details).slice(0, 1000);
  const issueId = await nextId(ctx.db, 'PIS');
  await ctx.db.query(
    `insert into public.payout_issues (id, trade_in_id, voucher_id, vendor_id, branch_id, customer_id, reported_text)
     values ($1,$2,$3,$4,$5,$6,$7)`, [issueId, t.id, v.id, t.vendor_id, t.branch_id, ctx.p.principalId, details || null]);
  await ctx.db.query(
    `insert into public.payout_acknowledgments (trade_in_id, voucher_id, customer_id, response, amount, currency, acknowledgment_text, notification_id, issue_id, request_id)
     values ($1,$2,$3,'NOT_RECEIVED',$4,$5,$6,$7,$8,$9)`,
    [t.id, v.id, ctx.p.principalId, v.customer_value, v.currency?.trim() || CURRENCY, `Not received.${details ? ` ${details}` : ''}`, n?.id ?? null, issueId, ctx.meta.requestId]);
  await updateById(ctx.db, 'trade_ins', t.id, { customer_ack_status: 'NOT_RECEIVED' });
  if (n) await ctx.db.query(`update public.notifications set action_state = 'NOT_RECEIVED', action_updated_at = now() where id = $1`, [n.id]);
  await audit(ctx, PAYOUT_ACTIONS.CUSTOMER_NOT_RECEIVED, 'TRADEIN', t.id, {
    vendorId: t.vendor_id, branchId: t.branch_id, oldValue: 'PENDING', newValue: 'NOT_RECEIVED',
    details: { issueId, voucherId: v.id, details, notificationId: n?.id ?? '' },
  });
  const label = PAYOUT_INFO[v.payout_method].label;
  const msg = `${t.id}: the customer reports the ${label.toLowerCase()} ${v.voucher_number} (${formatMoney(toCentsOrNull(v.customer_value) ?? 0)} ${CURRENCY}) was not received.${details ? ` "${details}"` : ''}`;
  await notify(ctx.db, { audienceType: 'VENDOR', audienceId: t.vendor_id, branchId: t.branch_id, kind: NOTIFY.COLLECTION_EXCEPTION,
    title: `Payout reported not received: ${t.id}`, message: msg, entityType: 'TRADEIN', entityId: t.id });
  await notify(ctx.db, { audienceType: 'PLATFORM', kind: NOTIFY.COLLECTION_EXCEPTION, title: `Payout issue ${issueId}`, message: msg,
    entityType: 'TRADEIN', entityId: t.id });
  return { ok: true, tradeInId: t.id, issueId, message: atPlace('Thank you. We have told the shop and Qatar Mobile, and will contact you.', await placeOfTradeIn(ctx.db, t)) };
}

/* ===================================================================== issues */

interface IssueRow {
  id: string; trade_in_id: string; voucher_id: string | null; vendor_id: string; branch_id: string; customer_id: string; status: string;
  reported_text: string | null; reported_at: Date; resolution: string | null; resolution_note: string | null; resolved_by: string | null; resolved_at: Date | null;
}

async function issueView(L: Lookups, db: Queryable, r: IssueRow) {
  const t = (await db.query<PayoutRow>('select * from public.trade_ins where id = $1', [r.trade_in_id])).rows[0];
  const v = r.voucher_id ? (await db.query<VoucherRecord>('select * from public.vouchers where id = $1', [r.voucher_id])).rows[0] : undefined;
  return {
    issueId: r.id, tradeInId: r.trade_in_id, status: r.status, vendorId: r.vendor_id, vendorName: (await L.vendor(r.vendor_id))?.name ?? '',
    branchId: r.branch_id, branchName: (await L.branch(r.branch_id))?.name ?? '', customerName: t?.customer_name ?? '',
    customerPhone: formatPhone(t?.customer_phone), device: t ? deviceLabel(t) : '', amount: v ? m(v.customer_value) : m(t?.final_customer_value),
    method: v?.payout_method ?? t?.payout_method ?? '', methodLabel: PAYOUT_INFO[(v?.payout_method ?? t?.payout_method ?? 'PARTNER_VOUCHER') as PayoutMethod]?.label ?? '',
    reference: v?.voucher_number ?? '', externalReference: v?.external_reference ?? '', reportedText: r.reported_text ?? '',
    reportedDate: fmtDateTime(r.reported_at), resolution: r.resolution ?? '', resolutionNote: r.resolution_note ?? '',
    resolvedBy: r.resolved_by ?? '', resolvedDate: fmtDateTime(r.resolved_at), voucherStatus: v?.status ?? '',
    ackStatus: t?.customer_ack_status ?? '', ackLabel: t ? ACK_LABEL[t.customer_ack_status] : '',
  };
}

/** payout.issues: open and recent issues, scoped to the vendor/branch of the caller. */
export async function listIssues(ctx: Ctx, f: { status?: string; vendorId?: string }) {
  const params: unknown[] = []; const where: string[] = [];
  if (!ctx.p.isPlatform) {
    params.push(ctx.p.vendorId); where.push(`vendor_id = $${params.length}`);
    if (ctx.p.branchId) { params.push(ctx.p.branchId); where.push(`branch_id = $${params.length}`); }
  } else if (trim(f.vendorId)) { params.push(trim(f.vendorId)); where.push(`vendor_id = $${params.length}`); }
  if (trim(f.status)) { params.push(trim(f.status).toUpperCase()); where.push(`status = $${params.length}`); }
  const rows = (await ctx.db.query<IssueRow>(
    `select * from public.payout_issues ${where.length ? `where ${where.join(' and ')}` : ''} order by (status = 'OPEN') desc, reported_at desc limit 500`, params)).rows;
  const L = new Lookups(ctx.db);
  const out = []; for (const r of rows) out.push(await issueView(L, ctx.db, r));
  return { ok: true, issues: out, open: out.filter((x) => x.status === 'OPEN').length };
}

/**
 * payout.resolveIssue: after investigation. PAYOUT_CONFIRMED = the payout was issued correctly; the customer
 * is asked again to confirm (acknowledgment stays mandatory). A corrected payout goes through void/reissue,
 * which resolves the issue itself. No second payout is ever created here.
 */
export async function resolveIssue(ctx: Ctx, p: { issueId: string; resolution?: string; note?: string }) {
  const r = (await ctx.db.query<IssueRow>('select * from public.payout_issues where id = $1 for update', [trim(p.issueId)])).rows[0];
  if (!r || (!ctx.p.isPlatform && (r.vendor_id !== ctx.p.vendorId || (ctx.p.branchId && r.branch_id !== ctx.p.branchId)))) {
    deny(ctx, 'object.payoutIssue', trim(p.issueId));
    throw notFound('Issue not found.');
  }
  if (r.status !== 'OPEN') return { ok: true, issueId: r.id, alreadyResolved: true, message: 'This issue is already resolved.' };
  const note = trim(p.note).slice(0, 1000);
  if (!note) throw fail('Describe what was checked and found. It is recorded.');
  const resolution = (trim(p.resolution).toUpperCase() || 'PAYOUT_CONFIRMED') as 'PAYOUT_CONFIRMED' | 'OTHER';
  if (resolution !== 'PAYOUT_CONFIRMED' && resolution !== 'OTHER') throw fail('Choose a resolution.');
  const t = await loadTradeInScoped<PayoutRow>(ctx, r.trade_in_id, { lock: true });
  const v = await liveVoucher(ctx.db, t, false);
  if (!v) throw fail('This trade-in has no live payout. Reissue the payout instead.');
  await updateById(ctx.db, 'payout_issues', r.id, { status: 'RESOLVED', resolution, resolution_note: note, resolved_by: who(ctx), resolved_at: now(), updated_at: now() });
  await updateById(ctx.db, 'trade_ins', t.id, { customer_ack_status: 'PENDING' });
  await sendAckNotification(ctx, { ...t, customer_ack_status: 'PENDING' }, v, true);
  await audit(ctx, PAYOUT_ACTIONS.ISSUE_RESOLVED, 'TRADEIN', t.id, {
    vendorId: t.vendor_id, branchId: t.branch_id, oldValue: 'NOT_RECEIVED', newValue: 'PENDING', details: { issueId: r.id, resolution, note },
  });
  return { ok: true, issueId: r.id, message: 'Resolved. The customer has been asked to confirm receipt again.' };
}

/** Called by void/reissue: an open issue on this trade-in is resolved as corrected. */
export async function resolveOpenIssueAsCorrected(ctx: Ctx, tradeInId: string, note: string) {
  const r = (await ctx.db.query<IssueRow>(`select * from public.payout_issues where trade_in_id = $1 and status = 'OPEN' for update`, [tradeInId])).rows[0];
  if (!r) return null;
  await updateById(ctx.db, 'payout_issues', r.id, { status: 'RESOLVED', resolution: 'PAYOUT_CORRECTED', resolution_note: note, resolved_by: who(ctx), resolved_at: now(), updated_at: now() });
  await audit(ctx, PAYOUT_ACTIONS.ISSUE_RESOLVED, 'TRADEIN', tradeInId, { details: { issueId: r.id, resolution: 'PAYOUT_CORRECTED', note } });
  return r.id;
}

/* ===================================================================== voucher verification and redemption */

const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;

/** Staff allowed to redeem: an employee of the vendor that issued the QM voucher, or a Qatar Mobile administrator. */
function canRedeem(ctx: Ctx, v: VoucherRecord): boolean {
  if (isPlatformAdmin(ctx.p)) return true;
  return ctx.p.isVendorScoped && ctx.p.vendorId === v.vendor_id;
}

async function findVoucher(ctx: Ctx, p: { token?: string; voucherNumber?: string }, lock: boolean): Promise<VoucherRecord> {
  const token = trim(p.token);
  const number = trim(p.voucherNumber).toUpperCase();
  let v: VoucherRecord | undefined;
  if (token && TOKEN_RE.test(token)) {
    v = (await ctx.db.query<VoucherRecord>(`select * from public.vouchers where qr_token = $1${lock ? ' for update' : ''}`, [token])).rows[0];
  } else if (number) {
    v = (await ctx.db.query<VoucherRecord>(`select * from public.vouchers where upper(voucher_number) = $1 and payout_method = 'QM_VOUCHER'${lock ? ' for update' : ''}`, [number])).rows[0];
  }
  if (!v || v.payout_method !== 'QM_VOUCHER' || !canRedeem(ctx, v)) {
    deny(ctx, 'voucher.verify', token ? 'token' : number);
    throw notFound('Voucher not found. Check the code and try again.');
  }
  return v;
}

function voucherState(v: VoucherRecord): { state: 'VALID' | 'REDEEMED' | 'EXPIRED' | 'VOIDED'; label: string } {
  if (v.status === 'VOIDED') return { state: 'VOIDED', label: 'Cancelled — not valid' };
  if (v.redemption_status === 'REDEEMED') return { state: 'REDEEMED', label: 'Already redeemed' };
  if (v.expires_at && new Date(v.expires_at).getTime() < Date.now()) return { state: 'EXPIRED', label: 'Expired' };
  return { state: 'VALID', label: 'Valid — not yet redeemed' };
}

async function staffVoucherView(ctx: Ctx, v: VoucherRecord) {
  const L = new Lookups(ctx.db);
  const t = (await ctx.db.query<PayoutRow>('select * from public.trade_ins where id = $1', [v.trade_in_id])).rows[0];
  const s = voucherState(v);
  return {
    voucherId: v.id, voucherNumber: v.voucher_number, tradeInId: v.trade_in_id, vendorId: v.vendor_id, amount: m(v.customer_value), currency: v.currency?.trim() || CURRENCY,
    state: s.state, stateLabel: s.label, redeemable: s.state === 'VALID', status: v.status, redemptionStatus: v.redemption_status,
    customerName: t?.customer_name ?? '', customerPhone: formatPhone(v.customer_mobile ?? t?.customer_phone),
    vendor: (await L.vendor(v.vendor_id))?.name ?? '', branch: (await L.branch(v.branch_id))?.name ?? '', device: t ? deviceLabel(t) : '',
    issuedDate: fmtDateTime(v.issued_at), expiresDate: fmtDate(v.expires_at), redeemedDate: fmtDateTime(v.redeemed_at),
    redeemedBy: v.redeemed_by ?? '', redeemedBranch: (await L.branch(v.redeemed_branch_id))?.name ?? '', redemptionReference: v.redemption_reference ?? '',
    customerAck: t ? ACK_LABEL[t.customer_ack_status] : '',
  };
}

/** voucher.verify: authorized Qatar Mobile staff see the redemption details (read-only, never redeems). */
export async function verifyVoucher(ctx: Ctx, p: { token?: string; voucherNumber?: string }) {
  const v = await findVoucher(ctx, p, false);
  return { ok: true, voucher: await staffVoucherView(ctx, v) };
}

/** voucher.redeem: atomic, once. The row is locked; the DB trigger refuses a second redemption, a void or an expired voucher. */
export async function redeemVoucher(ctx: Ctx, p: { token?: string; voucherNumber?: string; branchId?: string; transactionReference?: string }) {
  const v = await findVoucher(ctx, p, true);
  const s = voucherState(v);
  if (s.state === 'REDEEMED') throw fail(`Voucher ${v.voucher_number} was already redeemed on ${fmtDateTime(v.redeemed_at)}.`, { voucher: await staffVoucherView(ctx, v) });
  if (s.state !== 'VALID') throw fail(`Voucher ${v.voucher_number} cannot be redeemed: ${s.label.toLowerCase()}.`);
  const ref = trim(p.transactionReference).slice(0, 120);
  if (!ref) throw fail('Enter the sales transaction / invoice reference.');
  let branchId = ctx.p.branchId || trim(p.branchId);
  if (!branchId) throw fail('Choose the branch where the voucher is being redeemed.');
  const b = (await ctx.db.query<{ id: string; vendor_id: string; active: boolean }>('select id, vendor_id, active from public.branches where id = $1', [branchId])).rows[0];
  if (!b || !b.active || b.vendor_id !== v.vendor_id) throw fail('Choose an active branch of the issuing vendor.');
  branchId = b.id;
  const at = now();
  await updateById(ctx.db, 'vouchers', v.id, {
    redemption_status: 'REDEEMED', redeemed_at: at, redeemed_by: who(ctx), redeemed_branch_id: branchId, redemption_reference: ref,
  });
  await audit(ctx, PAYOUT_ACTIONS.VOUCHER_REDEEMED, 'VOUCHER', v.id, {
    vendorId: v.vendor_id, branchId, oldValue: 'UNREDEEMED', newValue: 'REDEEMED',
    details: { voucherNumber: v.voucher_number, tradeInId: v.trade_in_id, amount: m(v.customer_value), transactionReference: ref, employeeId: ctx.p.principalId },
  });
  const fresh = (await ctx.db.query<VoucherRecord>('select * from public.vouchers where id = $1', [v.id])).rows[0]!;
  return { ok: true, voucher: await staffVoucherView(ctx, fresh), message: `Voucher ${v.voucher_number} redeemed for ${formatMoney(toCentsOrNull(v.customer_value) ?? 0)} ${CURRENCY}.` };
}

/**
 * Public verification behind a QR code (no sign-in). Only what the paper already shows: the document
 * kind, its number, its state and, for a voucher, the value and expiry. No customer name or mobile.
 */
export async function publicVerify(db: Queryable, token: unknown) {
  const t = trim(token);
  if (!TOKEN_RE.test(t)) return { ok: false, message: 'This code is not valid.' };
  const v = (await db.query<VoucherRecord & { vendor_name: string }>(
    `select v.*, ve.name as vendor_name from public.vouchers v join public.vendors ve on ve.id = v.vendor_id where v.qr_token = $1`, [t])).rows[0];
  if (v) {
    const s = voucherState(v);
    return {
      ok: true, kind: 'VOUCHER', number: v.voucher_number, state: s.state, stateLabel: s.label, valid: s.state === 'VALID',
      amount: m(v.customer_value), currency: v.currency?.trim() || CURRENCY, issuedDate: fmtDate(v.issued_at), expiresDate: fmtDate(v.expires_at),
      vendor: v.vendor_name, redeemedDate: s.state === 'REDEEMED' ? fmtDate(v.redeemed_at) : '',
      note: 'Redemption is done by authorized Qatar Mobile staff only.',
    };
  }
  const o = (await db.query<PayoutRow & { vendor_name: string; branch_name: string }>(
    `select t.*, ve.name as vendor_name, b.name as branch_name from public.trade_ins t
       join public.vendors ve on ve.id = t.vendor_id join public.branches b on b.id = t.branch_id where t.verify_token = $1`, [t])).rows[0];
  if (o) {
    return {
      ok: true, kind: 'ORDER', number: o.id, state: o.status, stateLabel: statusLabel(o.status), valid: o.status !== 'CANCELLED',
      vendor: o.vendor_name, branch: o.branch_name, createdDate: fmtDate(o.created_at), device: deviceLabel(o),
      note: 'This code identifies a trade-in order. It is not a voucher and has no cash value.',
    };
  }
  return { ok: false, message: 'This code was not found.' };
}

export { ACTIONS, isBlank };
