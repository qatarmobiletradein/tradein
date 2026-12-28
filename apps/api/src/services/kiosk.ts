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
 *   The trade-in at the counter (owner decisions 2026-12-17 and 2026-12-18): the customer answers no questions.
 *   The staff member is the technician AND the receiver: kiosk.submitTradeIn, then the technician's own inspection
 *   (tech.openInspection / checkImei / saveInspection / uploadPhotos, kiosk trade-ins only), then
 *   kiosk.inspectionDone     photographs required, the inspection completed by the same completeInspection
 *   kiosk.finishTradeIn      the customer agrees; submitFinalOffer, no owner approval, acceptOffer, receiveDevice,
 *                            issueVoucher — the SAME states and functions as every trade-in
 *   kiosk.cancelTradeIn      the customer does not agree; the device is handed back
 *   kiosk.chooseBranch   the branch a store manager works at
 */
import { ACTIONS, CURRENCY, CUSTOMER_STATUS_TEXT, IMEI_FREE_STATUSES, COUNTER_ROLES, ROLES, type TradeInStatus } from '../../../../packages/domain/src/constants.js';
import { centsToDecimal, centsToNumber, toCents, toCentsOrNull } from '../../../../packages/shared/src/money.js';
import { fail, forbidden, invalid, notFound } from '../../../../packages/shared/src/errors.js';
import { deny, loadTradeInScoped } from '../../../../packages/auth/src/authz.js';
import { formatPhone, isValidImei, maskEmail, maskImei, maskPhone, normalizeEmail, normalizeImei, normalizePhone, normalizeSerial, statusLabel, trim } from '../../../../packages/shared/src/text.js';
import { fmtDateTime } from '../../../../packages/shared/src/time.js';
import type { Ctx } from '../context.js';
import { audit } from '../lib/audit.js';
import { nextId, nextTradeInId } from '../lib/ids.js';
import { acceptOffer, cancelTradeIn, createTradeInFor, receiveDevice, reloadTradeIn, transition, type CreateTradeInParams } from './tradeins.js';
import { completeInspection, submitFinalOffer } from './inspections.js';
import { deviceLabel, type TradeInRow } from './views.js';

const now = (): Date => new Date();

/** The agent's own kiosk: their partner and branch, both active (the principal check already refused otherwise). */
function kioskOf(ctx: Ctx): { vendorId: string; branchId: string } {
  if (!COUNTER_ROLES.includes(ctx.p.role) || !ctx.p.vendorId || !ctx.p.branchId) throw forbidden();
  return { vendorId: ctx.p.vendorId, branchId: ctx.p.branchId };
}

/** The branches a store manager can work at. */
async function openBranches(ctx: Ctx) {
  return (await ctx.db.query<{ id: string; name: string; vendor_name: string }>(
    `select b.id, b.name, v.name as vendor_name from public.branches b join public.vendors v on v.id = b.vendor_id
      where b.active and v.status = 'ACTIVE' order by v.name, b.display_order, b.name`)).rows
    .map((b) => ({ branchId: b.id, name: b.name, vendorName: b.vendor_name }));
}

/** kiosk.chooseBranch: a store manager covers every branch and works at one at a time (owner decision 2026-12-28). */
export async function chooseBranch(ctx: Ctx, p: { branchId: string }) {
  if (ctx.p.role !== ROLES.STORE_MANAGER) throw forbidden();
  const b = (await openBranches(ctx)).find((x) => x.branchId === trim(p.branchId));
  if (!b) throw fail('That branch is not open.');
  if (b.branchId !== ctx.p.branchId) {
    await ctx.db.query('update public.app_users set working_branch_id = $2 where id = $1', [ctx.p.principalId, b.branchId]);
    await audit(ctx, ACTIONS.BRANCH_ASSIGNED, 'USER', ctx.p.principalId, { oldValue: ctx.p.branchId, newValue: b.branchId, branchId: b.branchId, details: { workingBranch: true } });
  }
  return { ok: true, branchId: b.branchId, message: `You are working at ${b.name}.` };
}

export async function kioskContext(ctx: Ctx) {
  const branches = ctx.p.role === ROLES.STORE_MANAGER ? await openBranches(ctx) : undefined;
  if (branches && !ctx.p.branchId) {
    return { ok: true, agent: ctx.p.name, vendorId: '', branchId: '', vendorName: '', vendorCode: '', branchName: '', address: '', currency: CURRENCY, branches };
  }
  const k = kioskOf(ctx);
  const r = (await ctx.db.query<{ vendor_name: string; vendor_code: string; branch_name: string; address: string | null }>(
    `select v.name as vendor_name, v.code as vendor_code, b.name as branch_name, b.address
       from public.branches b join public.vendors v on v.id = b.vendor_id where b.id = $1`, [k.branchId])).rows[0];
  return {
    ok: true, agent: ctx.p.name, vendorId: k.vendorId, branchId: k.branchId,
    vendorName: r?.vendor_name ?? '', vendorCode: r?.vendor_code ?? '', branchName: r?.branch_name ?? '', address: r?.address ?? '',
    currency: CURRENCY, ...(branches ? { branches } : {}),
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
    // The customer's online trade-ins waiting at this branch (owner request 2026-12-28): the counter inspects them.
    onlineTradeIns: (await onlineWaiting(ctx, ctx.p.branchId as string, c.id)).map((r) => onlineView(r, ctx.p.branchId as string)),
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
    [id, name, phone, email, `Registered at the counter (${k.branchId}) by ${ctx.p.name}, ${fmtDateTime(new Date())}.`]);
  await audit(ctx, ACTIONS.CUSTOMER_REGISTERED, 'CUSTOMER', id, {
    vendorId: k.vendorId, branchId: k.branchId,
    details: { phone: maskPhone(phone), method: 'kiosk', registeredBy: ctx.p.principalId, ...(email ? { email: maskEmail(email) } : {}) },
  });
  return { ok: true, customer: { customerId: id, name, phone: formatPhone(phone), email: email ? maskEmail(email) : '' } };
}

export interface ManualDevice { brand?: string; model?: string; storage?: string; color?: string; basePrice?: unknown }

export async function submitTradeIn(ctx: Ctx, p: Omit<CreateTradeInParams, 'vendorId' | 'branchId' | 'conditionAnswers'> & { customerId?: string; vendorId?: string; branchId?: string; manual?: ManualDevice;
  idDocument?: string; dataConsent?: boolean }) {
  const k = kioskOf(ctx);
  // A store manager signed in on two tablets: never file a device at a branch other than the one on this screen.
  if (ctx.p.role === ROLES.STORE_MANAGER && trim(p.branchId) && trim(p.branchId) !== k.branchId) {
    throw fail('You changed branch on another screen. Go to Home, check the branch at the top and start again.');
  }
  const customerId = trim(p.customerId);
  if (!customerId) throw fail('Find or register the customer first.');
  await refuseOpenTradeIn(ctx, k, trim(p.imei) || trim(p.serialNumber));
  // A valid QID / passport and the customer's consent to the personal-data terms (Repair Acknowledgement, clause 08).
  const idDocument = trim(p.idDocument).toUpperCase().replace(/\s+/g, '');
  if (!/^[A-Z0-9-]{5,30}$/.test(idDocument)) throw fail('Enter the customer\u2019s QID or passport number.');
  if (p.dataConsent !== true) throw fail('The customer must consent to the personal-data terms before a trade-in.');
  const made = p.manual ? await manualTradeIn(ctx, k, customerId, p) : await counterTradeIn(ctx, k, customerId, p);
  await ctx.db.query('update public.trade_ins set customer_id_document = $2, data_consent_at = now() where id = $1', [made.tradeInId, idDocument]);
  return made;
}

async function counterTradeIn(ctx: Ctx, k: { vendorId: string; branchId: string }, customerId: string, p: Omit<CreateTradeInParams, 'vendorId' | 'branchId' | 'conditionAnswers'>) {
  const device: CreateTradeInParams = {
    vendorId: k.vendorId, branchId: k.branchId, variantId: p.variantId, colorId: p.colorId, imei: p.imei,
    serialNumber: p.serialNumber, notes: p.notes,
  };
  // The customer answers no questions: the staff member inspects the device at the counter (owner decision 2026-12-18).
  return createTradeInFor(ctx, customerId, device, { channel: 'KIOSK', staffId: ctx.p.principalId, inspectAtCounter: true });
}

/**
 * Online trade-ins (owner request 2026-12-28): a customer who ordered on the website for this branch brings the device to
 * the counter. The staff find it (customer's mobile, history search, or the list on the home page) and take it over: it
 * becomes a counter trade-in (inspection, the customer's approval at the counter, receipt), the change audited.
 */
const ONLINE_WAITING = ['PENDING_TECHNICIAN', 'INSPECTION_IN_PROGRESS'];
interface OnlineRow { id: string; customer_name: string; customer_phone: string; brand_snapshot: string | null; model_snapshot: string | null; storage_snapshot: string | null;
  imei: string | null; status: string; estimated_value: string | null; created_at: Date; branch_id?: string; branch_name?: string | null }
async function onlineWaiting(ctx: Ctx, branchId: string, customerId?: string): Promise<OnlineRow[]> {
  // With a customer: their online orders at any branch (owner 2026-12-28: the customer may come to another counter);
  // an order of another branch only while nobody has started inspecting it. Without: this branch's waiting orders.
  return (await ctx.db.query<OnlineRow>(
    `select t.id, t.customer_name, t.customer_phone, t.brand_snapshot, t.model_snapshot, t.storage_snapshot, t.imei, t.status, t.estimated_value, t.created_at,
            t.branch_id, b.name as branch_name
       from public.trade_ins t left join public.branches b on b.id = t.branch_id
      where t.channel = 'ONLINE' and t.status = any($2::text[])
        and (($3::text is null and t.branch_id = $1) or ($3::text is not null and t.customer_id = $3 and (t.branch_id = $1 or t.status = 'PENDING_TECHNICIAN')))
      order by t.created_at desc limit 100`, [branchId, ONLINE_WAITING, customerId ?? null])).rows;
}
function onlineView(r: OnlineRow, here?: string) {
  return { here: !here || r.branch_id === here, branchName: r.branch_name ?? '', tradeInId: r.id, customer: r.customer_name, phone: maskPhone(r.customer_phone), imei: r.imei ? maskImei(r.imei) : '',
    device: [r.brand_snapshot, r.model_snapshot, r.storage_snapshot].filter(Boolean).join(' '), status: r.status,
    estimate: r.estimated_value === null ? null : centsToNumber(toCentsOrNull(r.estimated_value) ?? 0), createdAt: fmtDateTime(r.created_at) };
}

/** kiosk.takeOnline: the counter takes over an online trade-in of its branch to inspect it now. */
export async function takeOnline(ctx: Ctx, p: { tradeInId?: string }) {
  const k = kioskOf(ctx);
  const t = (await ctx.db.query<{ id: string; branch_id: string; channel: string; status: string; customer_name: string; customer_phone: string;
    brand_snapshot: string | null; model_snapshot: string | null; storage_snapshot: string | null; imei: string | null }>(
    `select id, branch_id, channel, status, customer_name, customer_phone, brand_snapshot, model_snapshot, storage_snapshot, imei
       from public.trade_ins where id = $1 for update`, [trim(p.tradeInId)])).rows[0];
  if (!t) throw notFound('Trade-in not found.');
  const device = [t.brand_snapshot, t.model_snapshot, t.storage_snapshot].filter(Boolean).join(' ');
  // An online order of another branch moves to this counter, but only before anyone has started inspecting it.
  const moved = t.branch_id !== k.branchId;
  if (moved && (t.channel !== 'ONLINE' || t.status !== 'PENDING_TECHNICIAN')) { deny(ctx, 'kiosk.takeOnline.branch', t.id); throw notFound('Trade-in not found at this branch.'); }
  if (t.channel === 'KIOSK') return { ok: true, tradeInId: t.id, customer: t.customer_name, phone: maskPhone(t.customer_phone), device, imei: t.imei ?? '' };
  if (!ONLINE_WAITING.includes(t.status)) throw fail(`This online trade-in is "${statusLabel(t.status)}" and cannot be inspected at the counter.`);
  await ctx.db.query(`update public.trade_ins set channel = 'KIOSK', created_by_staff = coalesce(created_by_staff, $2), vendor_id = $3, branch_id = $4, updated_at = now() where id = $1`,
    [t.id, ctx.p.principalId, k.vendorId, k.branchId]);
  await audit(ctx, ACTIONS.KIOSK_ONLINE_TAKEN, 'TRADEIN', t.id, { oldValue: 'ONLINE', newValue: 'KIOSK', vendorId: k.vendorId, branchId: k.branchId,
    details: { note: 'Online trade-in taken over at the counter for inspection', status: t.status, ...(moved ? { movedFromBranch: t.branch_id } : {}) } });
  return { ok: true, tradeInId: t.id, customer: t.customer_name, phone: maskPhone(t.customer_phone), device, imei: t.imei ?? '', message: 'The online trade-in is now at the counter. Inspect the device.' };
}

/** Trade-ins the kiosk can carry on with: opened here, inspection not finished or customer not yet asked. */
const RESUMABLE = ['PENDING_TECHNICIAN', 'INSPECTION_IN_PROGRESS', 'INSPECTION_COMPLETED'];

/**
 * A device with an open trade-in (owner request 2026-12-19): when it was opened at this kiosk and is not finished,
 * the answer names it so the staff carry on with it instead of starting again.
 */
async function refuseOpenTradeIn(ctx: Ctx, k: { branchId: string }, typed: string) {
  if (!typed) return;
  const asImei = normalizeImei(typed);
  const key = asImei && /^\d{15}$/.test(asImei) ? asImei : normalizeSerial(typed);
  if (!key) return;
  const t = (await ctx.db.query<{ id: string; branch_id: string | null; channel: string | null; status: string; customer_name: string; customer_phone: string;
    brand_snapshot: string | null; model_snapshot: string | null; storage_snapshot: string | null }>(
    `select id, branch_id, channel, status, customer_name, customer_phone, brand_snapshot, model_snapshot, storage_snapshot from public.trade_ins
      where imei = $1 and status <> all($2::text[]) order by created_at desc limit 1`, [key, IMEI_FREE_STATUSES])).rows[0];
  if (!t) return;
  if (t.branch_id === k.branchId && t.channel === 'KIOSK' && RESUMABLE.includes(t.status)) {
    throw fail(`This device already has an open trade-in at this branch (${t.id}). Continue it.`, {
      openTradeInId: t.id, canContinue: true, customer: t.customer_name, phone: maskPhone(t.customer_phone),
      device: [t.brand_snapshot, t.model_snapshot, t.storage_snapshot].filter(Boolean).join(' '),
    });
  }
  if (t.channel === 'ONLINE' && (t.branch_id === k.branchId ? ONLINE_WAITING.includes(t.status) : t.status === 'PENDING_TECHNICIAN')) {
    throw fail(`This device has an online trade-in (${t.id}). Start its inspection here.`, {
      openTradeInId: t.id, canTakeOnline: true, customer: t.customer_name, phone: maskPhone(t.customer_phone),
      device: [t.brand_snapshot, t.model_snapshot, t.storage_snapshot].filter(Boolean).join(' '),
    });
  }
  const where = t.branch_id === k.branchId ? `at this branch (${t.id}, ${statusLabel(t.status).toLowerCase()})` : 'elsewhere';
  throw fail(`This device already has an open trade-in ${where}. It cannot be traded in again until that one is finished or cancelled.`);
}

export async function kioskTradeIns(ctx: Ctx) {
  const k = kioskOf(ctx);
  const rows = (await ctx.db.query<{
    id: string; customer_name: string; customer_phone: string; brand_snapshot: string | null; model_snapshot: string | null;
    storage_snapshot: string | null; status: string; estimated_value: string | null; final_customer_value: string | null; created_at: Date;
  }>(`select id, customer_name, customer_phone, brand_snapshot, model_snapshot, storage_snapshot, status,
             estimated_value, final_customer_value, created_at
        from public.trade_ins
       where branch_id = $1 and channel = 'KIOSK' and (created_at > now() - interval '30 days' or status = any($2::text[]))
       order by created_at desc limit 200`, [k.branchId, RESUMABLE])).rows;
  return {
    ok: true, currency: CURRENCY, online: (await onlineWaiting(ctx, k.branchId)).map((r) => onlineView(r)),
    tradeIns: rows.map((r) => ({
      tradeInId: r.id, customer: r.customer_name, phone: maskPhone(r.customer_phone),
      device: [r.brand_snapshot, r.model_snapshot, r.storage_snapshot].filter(Boolean).join(' '),
      status: r.status, statusLabel: CUSTOMER_STATUS_TEXT[r.status as TradeInStatus]?.label ?? statusLabel(r.status),
      value: centsToNumber(toCentsOrNull(r.final_customer_value ?? r.estimated_value) ?? 0),
      valueIsFinal: r.final_customer_value !== null, createdAt: fmtDateTime(r.created_at),
    })),
  };
}

/**
 * A device that is not in the catalogue (owner decisions 2026-12-17 and 2026-12-18): the store manager writes the device
 * and its base price by hand. The trade-in then follows the same inspection, grade and states; its value is the manual
 * base price times the grade's percentage (quoteTradeIn).
 */
async function manualTradeIn(ctx: Ctx, k: { vendorId: string; branchId: string }, customerId: string,
  p: { imei?: string; serialNumber?: string; notes?: string; manual?: ManualDevice }) {
  if (ctx.p.role !== ROLES.STORE_MANAGER) { deny(ctx, 'kiosk.manualDevice', customerId); throw fail('Only a store manager can enter a device that is not in the list.'); }
  const m = p.manual ?? {};
  const brand = trim(m.brand).replace(/\s+/g, ' ').slice(0, 60);
  const model = trim(m.model).replace(/\s+/g, ' ').slice(0, 120);
  if (brand.length < 2 || model.length < 1) throw fail('Write the brand and the model of the device.');
  let base: number;
  try { base = toCents(m.basePrice); } catch { throw invalid('Enter the base price as an amount, for example 1200.'); }
  if (!(base > 0)) throw fail('Enter the base price of the device (its value in perfect condition).');
  const cust = (await ctx.db.query<{ id: string; full_name: string; phone: string; status: string }>(
    'select id, full_name, phone, status from public.customers where id = $1', [customerId])).rows[0];
  if (!cust || cust.status !== 'ACTIVE') throw fail('Customer not found.');
  const typed = trim(p.imei) || trim(p.serialNumber);
  const asImei = normalizeImei(typed);
  let imei: string; let idType: 'IMEI' | 'SERIAL';
  if (asImei && /^\d{15}$/.test(asImei)) {
    if (!isValidImei(asImei)) throw fail('That IMEI is not valid. Dial *#06# and check the 15 digits.');
    imei = asImei; idType = 'IMEI';
  } else {
    const serial = normalizeSerial(typed);
    if (!serial) throw fail('Enter the 15-digit IMEI or the serial number (4-30 letters and digits) of the device.');
    imei = serial; idType = 'SERIAL';
  }
  const dup = await ctx.db.query('select 1 from public.trade_ins where imei = $1 and status <> all($2::text[]) limit 1', [imei, IMEI_FREE_STATUSES]);
  if (dup.rowCount) throw fail('There is already an open trade-in for this device.');
  const vendor = (await ctx.db.query<{ code: string }>('select code from public.vendors where id = $1', [k.vendorId])).rows[0];
  const id = await nextTradeInId(ctx.db, vendor?.code ?? 'QM');
  await ctx.db.query(
    `insert into public.trade_ins
       (id, customer_id, vendor_id, branch_id, product_id, variant_id, color_id, brand_snapshot, category_snapshot, model_snapshot,
        storage_snapshot, color_snapshot, imei, serial_number, customer_name, customer_phone, condition_answers, estimated_score,
        estimated_grade, estimated_value, currency, status, device_received, notes, operation_id, identifier_type, channel,
        created_by_staff, manual_device, manual_base_price)
     values ($1,$2,$3,$4,null,null,null,$5,null,$6,$7,$8,$9,$10,$11,$12,'{}'::jsonb,null,null,null,'QAR','PENDING_TECHNICIAN',false,$13,$14,$15,
        'KIOSK',$16,true,$17)`,
    [id, cust.id, k.vendorId, k.branchId, brand, model, trim(m.storage).slice(0, 40) || null, trim(m.color).slice(0, 40) || null, imei,
      idType === 'SERIAL' ? imei : null, cust.full_name, cust.phone, trim(p.notes) || null, ctx.operationId || null, idType,
      ctx.p.principalId, centsToDecimal(base)]);
  await audit(ctx, ACTIONS.TRADEIN_CREATED, 'TRADEIN', id, {
    newValue: centsToNumber(base), vendorId: k.vendorId, branchId: k.branchId,
    details: { channel: 'KIOSK', manualDevice: true, device: `${brand} ${model}`, basePrice: centsToNumber(base), imeiMasked: maskImei(imei), customerId: cust.id },
  });
  return { ok: true, tradeInId: id, estimate: null, manual: true, message: 'Trade-in opened for a device that is not in the list. Inspect it now.' };
}

/* ---------------------------------------------------------------- the trade-in at the counter */

/** At least this many photographs before the device is received: the staff member is the technician and the receiver. */
export const KIOSK_MIN_PHOTOS = 2;

async function kioskTradeIn(ctx: Ctx, tradeInId: string): Promise<TradeInRow> {
  const k = kioskOf(ctx);
  const t = await loadTradeInScoped<TradeInRow>(ctx, tradeInId, { lock: true });
  if ((t as TradeInRow & { channel?: string }).channel !== 'KIOSK' || t.branch_id !== k.branchId) {
    deny(ctx, 'kiosk.tradein', tradeInId);
    throw notFound('Trade-in not found.');
  }
  return t;
}

async function photoCount(ctx: Ctx, inspectionId: string | null): Promise<number> {
  if (!inspectionId) return 0;
  return (await ctx.db.query<{ n: number }>('select count(*)::int as n from public.inspection_photos where inspection_id = $1', [inspectionId])).rows[0]?.n ?? 0;
}

/**
 * kiosk.inspectionDone: the staff member finished the checks (the technician's screen and the technician's rules).
 * Photographs are required here: nobody else will see the device before it is received.
 */
export async function inspectionDone(ctx: Ctx, p: { tradeInId: string }) {
  const t = await kioskTradeIn(ctx, p.tradeInId);
  if (await photoCount(ctx, t.inspection_id) < KIOSK_MIN_PHOTOS) {
    throw fail(`Take at least ${KIOSK_MIN_PHOTOS} photographs of the device (front and back) before you finish.`);
  }
  const done = await completeInspection(ctx, { tradeInId: t.id });
  const r = (done as { result: { blocked: boolean; blockedReason?: string; priced: boolean; customerValue: number | null; gradeCode: string; gradeName: string; score: unknown; faults: unknown[] } }).result;
  return {
    ok: true, tradeInId: t.id, inspectedBy: ctx.p.name, result: r, device: deviceLabel(t), photos: await photoCount(ctx, t.inspection_id),
    value: r.customerValue, currency: CURRENCY, grade: r.gradeCode, gradeName: r.gradeName,
    message: r.blocked ? `This device cannot be accepted: ${r.blockedReason}` : 'Inspection finished. Show the customer the value.',
  };
}

/**
 * kiosk.finishTradeIn: the customer agrees at the counter. The value is the inspection's, priced by the same
 * submitFinalOffer as every trade-in (the store manager may change it, with a reason). No owner approval (owner decision
 * 2026-12-17): the walk runs through the SAME states and functions as every trade-in, then the device is received and
 * the partner receipt is issued.
 */
export async function finishTradeIn(ctx: Ctx, p: { tradeInId: string; adjustment?: unknown; adjustmentReason?: string; payoutMethod?: string; customerAgreed?: boolean }) {
  let t = await kioskTradeIn(ctx, p.tradeInId);
  if (p.customerAgreed !== true) throw fail('Confirm that the customer agrees to the value.');
  if (t.status !== 'INSPECTION_COMPLETED') throw fail('Finish the inspection first.');
  if (await photoCount(ctx, t.inspection_id) < KIOSK_MIN_PHOTOS) throw fail(`Take at least ${KIOSK_MIN_PHOTOS} photographs of the device first.`);
  const staff = `${ctx.p.name} (${ctx.p.principalId})`;

  const offer = await submitFinalOffer(ctx, t.id, { manualAdjustment: p.adjustment, manualAdjustmentReason: p.adjustmentReason }, { kiosk: true });
  t = await reloadTradeIn(ctx, t.id);
  t = await transition(ctx, t, 'FINAL_OFFER_READY', {
    owner_approved_by: staff, owner_approved_at: now(),
    owner_decision_note: 'Counter trade-in: inspected and completed at the counter, no owner approval needed (owner decision 2026-12-17).',
  }, ACTIONS.OWNER_APPROVED, { kiosk: true, finalValue: offer.finalValue, approvedBy: staff });

  await acceptOffer(ctx, { tradeInId: t.id, termsAccepted: true, payoutMethod: p.payoutMethod });
  await receiveDevice(ctx, { tradeInId: t.id, notes: `Inspected and received at the counter by ${ctx.p.name}.` });
  const { issueVoucher } = await import('./vouchers.js');
  const issued = await issueVoucher(ctx, { tradeInId: t.id, payoutMethod: p.payoutMethod }) as { voucherNumber?: string };
  await audit(ctx, ACTIONS.KIOSK_TRADEIN_COMPLETED, 'TRADEIN', t.id, {
    newValue: offer.finalValue, vendorId: t.vendor_id, branchId: t.branch_id,
    details: { customerId: t.customer_id, by: staff, inspectedBy: ctx.p.name, adjusted: !!p.adjustment && Number(p.adjustment) !== 0 },
  });
  return {
    ok: true, tradeInId: t.id, device: deviceLabel(t), grade: offer.grade, gradeName: offer.gradeName,
    finalValue: offer.finalValue, currency: CURRENCY, reference: issued.voucherNumber ?? '', inspectedBy: ctx.p.name,
    message: `Trade-in complete: ${offer.finalValue} ${CURRENCY}. Print the technical report and the receipt for the customer.`,
  };
}

/** kiosk.cancelTradeIn: the customer does not agree (or the device cannot be accepted); the device goes back to them. */
export async function cancelAtCounter(ctx: Ctx, p: { tradeInId: string; reason?: string }) {
  const t = await kioskTradeIn(ctx, p.tradeInId);
  return cancelTradeIn(ctx, { tradeInId: t.id, reason: trim(p.reason) || 'The customer did not agree to the value at the counter. The device was handed back.' });
}
