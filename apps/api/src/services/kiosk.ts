/**
 * Kiosk Management System, phase 1 (owner approval 2026-12-17): the kiosk agent's counter work.
 *
 * A kiosk agent is a Qatar Mobile employee at a kiosk inside a partner's store. Their account carries the
 * partner and the branch that host the kiosk, and every action here is placed there, whatever the screen sends.
 *
 *   kiosk.context          who and where: the agent, the store and the branch
 *   kiosk.findCustomer     a customer by mobile number (the agent asks the customer at the counter)
 *   kiosk.registerCustomer a new customer record with no online password (Qatar Mobile can set one later in
 *                          Customers › Set password, as for any customer)
 *   kiosk.submitTradeIn    the trade-in, through the SAME create path as the website (createTradeInFor,
 *                          channel KIOSK): same catalogue checks, IMEI rule, quote and states
 *   kiosk.tradeIns         this kiosk's trade-ins of the last 30 days and where each one stands
 *   kiosk.completeTradeIn  the whole trade-in at the counter (owner decision 2026-12-17): the staff member values
 *                          the device with the condition questions, the customer agrees there and then, the device
 *                          is received and the partner receipt is issued. No owner approval and no customer action:
 *                          the walk runs through the SAME states and the SAME functions as every trade-in
 *                          (createTradeInFor, quote, partnerFee, acceptOffer, receiveDevice, issueVoucher).
 *   kiosk.staff / saveStaff / setStaffPassword   a kiosk admin's own kiosk staff
 */
import { ACTIONS, CURRENCY, CUSTOMER_STATUS_TEXT, KIOSK_ROLES, ROLES, TRADEIN_CONFIG, type TradeInStatus } from '../../../../packages/domain/src/constants.js';
import {
  centsToDecimal, centsToNumber, clampCents, formatMoney, fraction4ToDecimal, microToDecimal, toCents, toCentsOrNull, variance,
} from '../../../../packages/shared/src/money.js';
import { fail, forbidden, invalid, notFound } from '../../../../packages/shared/src/errors.js';
import { deny, requireCanAdministerTarget } from '../../../../packages/auth/src/authz.js';
import { formatPhone, maskEmail, maskPhone, normalizeEmail, normalizePhone, statusLabel, trim } from '../../../../packages/shared/src/text.js';
import { fmtDateTime } from '../../../../packages/shared/src/time.js';
import type { Ctx } from '../context.js';
import { audit } from '../lib/audit.js';
import { nextId } from '../lib/ids.js';
import { loadGradeLadder, partnerFee, quote } from '../lib/rules.js';
import { acceptOffer, createTradeInFor, receiveDevice, reloadTradeIn, transition, type CreateTradeInParams } from './tradeins.js';
import { listStaff, saveStaffByMode } from './people.js';
import { adminSetStaffPassword } from './staff-auth.js';
import { deviceLabel } from './views.js';

const now = (): Date => new Date();

/** The agent's own kiosk: their partner and branch, both active (the principal check already refused otherwise). */
function kioskOf(ctx: Ctx): { vendorId: string; branchId: string } {
  if (!KIOSK_ROLES.includes(ctx.p.role) || !ctx.p.vendorId || !ctx.p.branchId) throw forbidden();
  return { vendorId: ctx.p.vendorId, branchId: ctx.p.branchId };
}

export async function kioskContext(ctx: Ctx) {
  const k = kioskOf(ctx);
  const r = (await ctx.db.query<{ vendor_name: string; vendor_code: string; branch_name: string; address: string | null }>(
    `select v.name as vendor_name, v.code as vendor_code, b.name as branch_name, b.address
       from public.branches b join public.vendors v on v.id = b.vendor_id where b.id = $1`, [k.branchId])).rows[0];
  return {
    ok: true, agent: ctx.p.name, vendorId: k.vendorId, branchId: k.branchId,
    vendorName: r?.vendor_name ?? '', vendorCode: r?.vendor_code ?? '', branchName: r?.branch_name ?? '', address: r?.address ?? '',
    currency: CURRENCY,
  };
}

export async function findCustomer(ctx: Ctx, p: { phone?: string }) {
  kioskOf(ctx);
  const phone = normalizePhone(p.phone);
  if (!phone) throw fail('Enter the customer\'s Qatar mobile number (8 digits).');
  if ((await ctx.db.query('select 1 from public.app_users where phone = $1', [phone])).rowCount) {
    throw fail('That number belongs to a staff account. Use the customer\'s own number.');
  }
  const c = (await ctx.db.query<{ id: string; full_name: string; phone: string; email: string | null; status: string }>(
    'select id, full_name, phone, email, status from public.customers where phone = $1', [phone])).rows[0];
  if (!c) return { ok: true, found: false, phone: formatPhone(phone) };
  if (c.status !== 'ACTIVE') throw fail('This customer account is not active. Ask Qatar Mobile to check it.');
  await audit(ctx, ACTIONS.KIOSK_CUSTOMER_LOOKUP, 'CUSTOMER', c.id, { vendorId: ctx.p.vendorId, branchId: ctx.p.branchId });
  return {
    ok: true, found: true,
    customer: { customerId: c.id, name: c.full_name, phone: formatPhone(c.phone), email: c.email ? maskEmail(c.email) : '' },
  };
}

export async function registerCustomer(ctx: Ctx, p: { fullName?: string; phone?: string; email?: string }) {
  const k = kioskOf(ctx);
  const phone = normalizePhone(p.phone);
  if (!phone) throw fail('Enter the customer\'s Qatar mobile number (8 digits).');
  const name = trim(p.fullName).replace(/\s+/g, ' ');
  if (name.length < 3) throw fail('Enter the customer\'s full name.');
  const email = normalizeEmail(p.email) || null;
  if (trim(p.email) && !email) throw fail('That email address does not look right. Check it or leave it empty.');
  // Same lock and the same uniqueness rules as online registration.
  await ctx.db.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`qm.register:${phone}`]);
  const clash = await ctx.db.query('select 1 from public.app_users where phone = $1 union all select 1 from public.customers where phone = $1', [phone]);
  if (clash.rowCount) throw fail('That number already has an account. Search for it instead.');
  if (email) {
    const taken = (await ctx.db.query(
      `select 1 from public.customers where email is not null and lower(btrim(email)) = $1
       union all select 1 from public.app_users where email is not null and lower(btrim(email)) = $1`, [email])).rowCount;
    if (taken) throw fail('That email address is already used by another account. Leave it empty or use another one.');
  }
  const id = await nextId(ctx.db, 'CUS');
  await ctx.db.query(
    `insert into public.customers (id, auth_user_id, full_name, phone, email, status, notes) values ($1, null, $2, $3, $4, 'ACTIVE', $5)`,
    [id, name, phone, email, `Registered at the kiosk (${k.branchId}) by ${ctx.p.name}, ${fmtDateTime(new Date())}.`]);
  await audit(ctx, ACTIONS.CUSTOMER_REGISTERED, 'CUSTOMER', id, {
    vendorId: k.vendorId, branchId: k.branchId,
    details: { phone: maskPhone(phone), method: 'kiosk', registeredBy: ctx.p.principalId, ...(email ? { email: maskEmail(email) } : {}) },
  });
  return { ok: true, customer: { customerId: id, name, phone: formatPhone(phone), email: email ? maskEmail(email) : '' } };
}

export async function submitTradeIn(ctx: Ctx, p: Omit<CreateTradeInParams, 'vendorId' | 'branchId'> & { customerId?: string; vendorId?: string; branchId?: string }) {
  const k = kioskOf(ctx);
  const customerId = trim(p.customerId);
  if (!customerId) throw fail('Find or register the customer first.');
  const device: CreateTradeInParams = {
    vendorId: k.vendorId, branchId: k.branchId, variantId: p.variantId, colorId: p.colorId, imei: p.imei,
    serialNumber: p.serialNumber, conditionAnswers: p.conditionAnswers, notes: p.notes,
  };
  return createTradeInFor(ctx, customerId, device,
    { channel: 'KIOSK', staffId: ctx.p.principalId });
}

export async function kioskTradeIns(ctx: Ctx) {
  const k = kioskOf(ctx);
  const rows = (await ctx.db.query<{
    id: string; customer_name: string; customer_phone: string; brand_snapshot: string | null; model_snapshot: string | null;
    storage_snapshot: string | null; status: string; estimated_value: string | null; final_customer_value: string | null; created_at: Date;
  }>(`select id, customer_name, customer_phone, brand_snapshot, model_snapshot, storage_snapshot, status,
             estimated_value, final_customer_value, created_at
        from public.trade_ins
       where branch_id = $1 and channel = 'KIOSK' and created_at > now() - interval '30 days'
       order by created_at desc limit 100`, [k.branchId])).rows;
  return {
    ok: true, currency: CURRENCY,
    tradeIns: rows.map((r) => ({
      tradeInId: r.id, customer: r.customer_name, phone: maskPhone(r.customer_phone),
      device: [r.brand_snapshot, r.model_snapshot, r.storage_snapshot].filter(Boolean).join(' '),
      status: r.status, statusLabel: CUSTOMER_STATUS_TEXT[r.status as TradeInStatus]?.label ?? statusLabel(r.status),
      value: centsToNumber(toCentsOrNull(r.final_customer_value ?? r.estimated_value) ?? 0),
      valueIsFinal: r.final_customer_value !== null, createdAt: fmtDateTime(r.created_at),
    })),
  };
}

/* ---------------------------------------------------------------- the whole trade-in at the counter */

export async function completeTradeIn(ctx: Ctx, p: Omit<CreateTradeInParams, 'vendorId' | 'branchId'> & {
  customerId?: string; vendorId?: string; branchId?: string; adjustment?: unknown; adjustmentReason?: string; payoutMethod?: string;
}) {
  kioskOf(ctx);
  // 1. The trade-in, exactly as the website creates it (catalogue, IMEI rule, the questionnaire's grade and value).
  const created = await submitTradeIn(ctx, p);
  let t = await reloadTradeIn(ctx, created.tradeInId);

  // 2. The value: the questionnaire's grade, priced by the same quote path as every offer.
  const ladder = await loadGradeLadder(ctx.db);
  const grade = ladder.find((g) => g.code === t.estimated_grade);
  if (!grade) throw fail('The grade ladder is not configured.');
  const priced = await quote(ctx.db, t.variant_id, grade.code, t.vendor_id, now(), ladder);
  if (!priced.ok) throw fail(priced.message);

  // A kiosk admin may adjust the value, with a reason (owner decision 2026-12-17); a kiosk agent may not.
  let adjustment = 0; let adjustmentReason = '';
  const rawAdj = p.adjustment;
  if (rawAdj !== undefined && rawAdj !== '' && rawAdj !== null && Number(rawAdj) !== 0) {
    if (ctx.p.role !== ROLES.KIOSK_ADMIN) {
      deny(ctx, 'kiosk.adjustment', t.id);
      throw fail('Only the kiosk admin can change the value.');
    }
    try { adjustment = toCents(rawAdj); } catch { throw invalid('Enter the adjustment as an amount, for example -50 or 25.'); }
    adjustmentReason = trim(p.adjustmentReason);
    if (!adjustmentReason) throw fail('Give a reason for changing the value.');
  }
  const finalCents = clampCents(priced.q.valueCents + adjustment);
  if (finalCents === 0 && !TRADEIN_CONFIG.ALLOW_ZERO_VALUE) throw fail('This device values to zero and cannot be accepted.');
  const fee = await partnerFee(ctx.db, t.vendor_id, finalCents, t.product_id, now());
  const v = variance(toCentsOrNull(t.estimated_value) ?? 0, finalCents);
  const staff = `${ctx.p.name} (${ctx.p.principalId})`;

  // 3. The same states as every trade-in, walked at the counter by the staff member.
  t = await transition(ctx, t, 'INSPECTION_IN_PROGRESS', { technician: ctx.p.name }, ACTIONS.INSPECTION_STARTED, { kiosk: true, by: staff });
  t = await transition(ctx, t, 'INSPECTION_COMPLETED', { condition_score: t.estimated_score ?? null }, ACTIONS.GRADE_COMPUTED,
    { kiosk: true, note: 'Checked at the kiosk counter with the condition questions.' });
  t = await transition(ctx, t, 'AWAITING_OWNER_APPROVAL', {
    grade_code: grade.code, grade_percentage_snapshot: fraction4ToDecimal(priced.q.gradePercentageBp),
    base_price_snapshot: centsToDecimal(priced.q.basePriceCents), price_effective_date: priced.q.priceEffectiveDate,
    pricing_source: priced.q.source, pricing_rule_id: priced.q.priceId, calculated_grade_value: centsToDecimal(priced.q.valueCents),
    manual_adjustment: centsToDecimal(adjustment), manual_adjustment_reason: adjustmentReason || null,
    manual_adjustment_by: adjustment ? ctx.p.principalId : null,
    final_customer_value: centsToDecimal(finalCents), price_variance: centsToDecimal(v.amount), price_variance_pct: v.percent,
    commission_rule_id: fee.commissionRuleId || null, commission_type_snapshot: fee.commissionType,
    commission_rate_snapshot: microToDecimal(fee.commissionRateMicro), commission_value: centsToDecimal(fee.commissionCents),
    total_settlement: centsToDecimal(fee.totalSettlementCents), currency: CURRENCY,
  }, ACTIONS.OFFER_SUBMITTED, {
    kiosk: true, grade: grade.code, basePrice: centsToNumber(priced.q.basePriceCents), gradeValue: centsToNumber(priced.q.valueCents),
    adjustment: centsToNumber(adjustment), finalValue: centsToNumber(finalCents), commission: centsToNumber(fee.commissionCents),
  });
  if (adjustment !== 0) {
    await audit(ctx, ACTIONS.MANUAL_OVERRIDE, 'TRADEIN', t.id, {
      oldValue: centsToNumber(priced.q.valueCents), newValue: centsToNumber(finalCents), vendorId: t.vendor_id, branchId: t.branch_id,
      details: { reason: adjustmentReason, kiosk: true },
    });
  }
  t = await transition(ctx, t, 'FINAL_OFFER_READY', {
    owner_approved_by: staff, owner_approved_at: now(),
    owner_decision_note: 'Kiosk trade-in: completed at the kiosk, no owner approval needed (owner decision 2026-12-17).',
  }, ACTIONS.OWNER_APPROVED, { kiosk: true, finalValue: centsToNumber(finalCents), approvedBy: staff });

  // 4. The customer agrees at the counter, the device is received, and the partner receipt is issued.
  await acceptOffer(ctx, { tradeInId: t.id, termsAccepted: true, payoutMethod: p.payoutMethod });
  await receiveDevice(ctx, { tradeInId: t.id, notes: 'Received at the kiosk.' });
  const { issueVoucher } = await import('./vouchers.js');
  const issued = await issueVoucher(ctx, { tradeInId: t.id, payoutMethod: p.payoutMethod }) as { voucherNumber?: string };
  await audit(ctx, ACTIONS.KIOSK_TRADEIN_COMPLETED, 'TRADEIN', t.id, {
    newValue: centsToNumber(finalCents), vendorId: t.vendor_id, branchId: t.branch_id,
    details: { customerId: t.customer_id, by: staff, adjusted: adjustment !== 0 },
  });
  return {
    ok: true, tradeInId: t.id, device: deviceLabel(t), grade: grade.code, gradeName: grade.name,
    finalValue: centsToNumber(finalCents), currency: CURRENCY, reference: issued.voucherNumber ?? '',
    message: `Trade-in complete: ${formatMoney(finalCents)} ${CURRENCY}. Give the customer the printed receipt for the partner's counter.`,
  };
}

/* ---------------------------------------------------------------- a kiosk admin's own staff */

export async function kioskStaff(ctx: Ctx) {
  kioskOf(ctx);
  return listStaff(ctx, {});
}

export async function saveKioskStaff(ctx: Ctx, p: Record<string, string | undefined>) {
  const k = kioskOf(ctx);
  // Always placed at this kiosk; the only role a kiosk admin grants is kiosk agent (checked again by the grant rules).
  return saveStaffByMode(ctx, { ...p, vendorId: k.vendorId, branchId: k.branchId, role: p.role ?? (p.mode === 'CREATE' ? ROLES.KIOSK_AGENT : undefined) });
}

export async function setKioskStaffPassword(ctx: Ctx, p: { userId?: string; password?: string }) {
  kioskOf(ctx);
  const target = (await ctx.db.query<{ id: string; role: string | null; vendor_id: string | null; branch_id: string | null }>(
    'select id, role, vendor_id, branch_id from public.app_users where id = $1', [trim(p.userId)])).rows[0];
  if (!target) throw notFound('That person does not exist.');
  requireCanAdministerTarget(ctx, target);
  return adminSetStaffPassword(ctx, p);
}
