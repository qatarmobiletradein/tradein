/**
 * Kiosk Management System, phase 2 (owner request 2026-12-18): Repair and Screen protection at the kiosk,
 * on one catalogue that is configured, not coded.
 *
 *   kiosk.serviceItems       the items this kiosk offers (for every kiosk, or for this kiosk only)
 *   kiosk.saveServiceItem    a store manager adds or changes the items of their own kiosk
 *   admin.kioskServiceItems / admin.saveKioskServiceItem   a platform admin, for every kiosk or one kiosk
 *   kiosk.createOrder        a repair job card (RECEIVED: the customer's problem) or a screen-protection sale
 *                            (COMPLETED, paid at once)
 *   kiosk.repairItems        the items a repair is billed with: services, parts of the store, the price list
 *   kiosk.diagnoseOrder      the technician's diagnosis and the items chosen from that list, with their amounts (DIAGNOSED)
 *   kiosk.orders / kiosk.order          this kiosk's jobs and one job (with its lines, for the receipt)
 *   kiosk.updateOrder        the customer agrees (IN_PROGRESS: the parts leave the store) -> READY -> DELIVERED (paid),
 *                            or CANCELLED (the parts go back)
 *
 * Every price is the item's price at the time of the order, frozen on the order line; an item marked
 * price_editable takes the price the staff member enters at the counter (a quote).
 */
import { ACTIONS, ADMIN_ONLY, CURRENCY, COUNTER_ROLES, ROLES, STOCK_MANAGERS, STOCK_OVERSEERS } from '../../../../packages/domain/src/constants.js';
import { centsToDecimal, centsToNumber, toCents, toCentsOrNull } from '../../../../packages/shared/src/money.js';
import { fail, forbidden, invalid, notFound } from '../../../../packages/shared/src/errors.js';
import { deny } from '../../../../packages/auth/src/authz.js';
import { formatPhone, isValidImei, normalizeImei, trim, truthy } from '../../../../packages/shared/src/text.js';
import { fmtDateTime } from '../../../../packages/shared/src/time.js';
import type { Ctx } from '../context.js';
import { audit } from '../lib/audit.js';
import { nextId } from '../lib/ids.js';
import { createBatch, markCollected } from './collections.js';

export const KIOSK_SERVICES = ['REPAIR', 'SCREEN_PROTECTION'] as const;
export type KioskService = (typeof KIOSK_SERVICES)[number];
export const KIOSK_PAYMENT_METHODS = ['CASH', 'CARD', 'PARTNER_POS'] as const;

/** What a repair can move to from where it is. */
const REPAIR_FLOW: Record<string, readonly string[]> = {
  RECEIVED: ['CANCELLED'],
  DIAGNOSED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['READY', 'CANCELLED'],
  READY: ['DELIVERED', 'IN_PROGRESS'],
  DELIVERED: [],
  CANCELLED: [],
};
const STATUS_LABEL: Record<string, string> = {
  RECEIVED: 'Received — waiting for diagnosis', DIAGNOSED: 'Diagnosed — waiting for the customer', IN_PROGRESS: 'In repair', READY: 'Ready for collection', DELIVERED: 'Delivered',
  AWAITING_PAYMENT: 'Waiting for payment at the Carrefour POS', COMPLETED: 'Completed', CANCELLED: 'Cancelled',
};

interface ItemRow {
  id: string; service: KioskService; name: string; name_ar: string | null; category: string | null; description: string | null;
  price: string; price_editable: boolean; warranty_days: number | null; vendor_id: string | null; branch_id: string | null;
  active: boolean; display_order: number; updated_at: Date; updated_by: string | null; branch_name?: string | null;
  stock_item_id: string | null; stock_name?: string | null;
}
interface OrderRow {
  id: string; service: KioskService; vendor_id: string; branch_id: string; customer_id: string; customer_name: string | null;
  customer_phone: string | null; created_by_staff: string; device: string | null; imei: string | null; status: string;
  total: string; currency: string; payment_method: string | null; payment_reference: string | null; paid_at: Date | null; notes: string | null;
  status_note: string | null; created_at: Date; updated_at: Date; completed_at: Date | null;
  complaint: string | null; diagnosis: string | null; diagnosed_by: string | null; diagnosed_at: Date | null;
  labour_description: string | null; labour_price: string | null; parts_taken: boolean; remark: string | null;
  staff_name?: string | null; branch_name?: string | null; vendor_name?: string | null; branch_address?: string | null;
}

function kioskOf(ctx: Ctx): { vendorId: string; branchId: string } {
  if (!COUNTER_ROLES.includes(ctx.p.role) || !ctx.p.vendorId || !ctx.p.branchId) throw forbidden();
  return { vendorId: ctx.p.vendorId, branchId: ctx.p.branchId };
}

function serviceOf(v: unknown): KioskService {
  const s = trim(String(v ?? '')).toUpperCase();
  if (!(KIOSK_SERVICES as readonly string[]).includes(s)) throw invalid('Choose the service: REPAIR or SCREEN_PROTECTION.');
  return s as KioskService;
}

function itemView(r: ItemRow) {
  return {
    itemId: r.id, service: r.service, name: r.name, nameAr: r.name_ar ?? '', category: r.category ?? '', description: r.description ?? '',
    price: centsToNumber(toCentsOrNull(r.price) ?? 0), priceEditable: r.price_editable, warrantyDays: r.warranty_days,
    scope: r.branch_id ? 'KIOSK' : 'ALL', branchId: r.branch_id ?? '', branchName: r.branch_name ?? '', vendorId: r.vendor_id ?? '',
    active: r.active, displayOrder: r.display_order, updatedAt: fmtDateTime(r.updated_at), updatedBy: r.updated_by ?? '',
    stockItemId: r.stock_item_id ?? '', stockName: r.stock_name ?? '',
  };
}

/* ---------------------------------------------------------------- the catalogue */

/** kiosk.serviceItems: what this kiosk offers (items for every kiosk, and this kiosk's own). */
export async function kioskServiceItems(ctx: Ctx, p: { service?: string; includeInactive?: boolean }) {
  const k = kioskOf(ctx);
  const service = p.service ? serviceOf(p.service) : null;
  const all = truthy(p.includeInactive) && ctx.p.role === ROLES.STORE_MANAGER;
  const rows = (await ctx.db.query<ItemRow>(
    `select i.*, b.name as branch_name, st.name as stock_name from public.kiosk_service_items i left join public.branches b on b.id = i.branch_id left join public.kiosk_stock_items st on st.id = i.stock_item_id
      where (i.branch_id is null or i.branch_id = $1) and ($2::text is null or i.service = $2) and ($3 or i.active)
      order by i.service, i.display_order, i.name`, [k.branchId, service, all])).rows;
  return { ok: true, currency: CURRENCY, items: rows.map(itemView), canManage: ctx.p.role === ROLES.STORE_MANAGER };
}

/** admin.kioskServiceItems: every item, for every kiosk and each kiosk. */
export async function adminServiceItems(ctx: Ctx, p: { service?: string }) {
  const service = p.service ? serviceOf(p.service) : null;
  const rows = (await ctx.db.query<ItemRow>(
    `select i.*, b.name as branch_name, st.name as stock_name from public.kiosk_service_items i left join public.branches b on b.id = i.branch_id left join public.kiosk_stock_items st on st.id = i.stock_item_id
      where ($1::text is null or i.service = $1) order by i.service, i.branch_id nulls first, i.display_order, i.name`, [service])).rows;
  const branches = (await ctx.db.query<{ id: string; name: string; vendor_id: string; vendor_name: string }>(
    `select b.id, b.name, b.vendor_id, v.name as vendor_name from public.branches b join public.vendors v on v.id = b.vendor_id
      where b.active order by v.name, b.name`)).rows;
  return {
    ok: true, currency: CURRENCY, items: rows.map(itemView),
    branches: branches.map((b) => ({ branchId: b.id, name: `${b.vendor_name} – ${b.name}`, vendorId: b.vendor_id })),
  };
}

interface SaveItem {
  itemId?: string; service?: string; name?: string; nameAr?: string; category?: string; description?: string; price?: unknown;
  priceEditable?: boolean; warrantyDays?: unknown; branchId?: string; active?: boolean; displayOrder?: unknown; stockItemId?: string;
}

/**
 * kiosk.saveServiceItem / admin.saveKioskServiceItem. A store manager creates and changes only the items of their own
 * kiosk (an item for every kiosk is the platform admin's); a platform admin chooses: every kiosk (no branch) or one.
 */
export async function saveServiceItem(ctx: Ctx, p: SaveItem) {
  const isPlatform = ADMIN_ONLY.includes(ctx.p.role);
  const k = isPlatform ? null : kioskOf(ctx);
  if (!isPlatform && ctx.p.role !== ROLES.STORE_MANAGER) { deny(ctx, 'kiosk.saveServiceItem', ctx.p.role); throw forbidden(); }

  let existing: ItemRow | undefined;
  if (trim(p.itemId)) {
    existing = (await ctx.db.query<ItemRow>('select * from public.kiosk_service_items where id = $1 for update', [trim(p.itemId)])).rows[0];
    if (!existing) throw notFound('Item not found.');
    if (k && existing.branch_id !== k.branchId) {
      deny(ctx, 'kiosk.serviceItem.scope', existing.id);
      throw fail(existing.branch_id ? 'Item not found.' : 'This item is set by Qatar Mobile for every branch. Ask an administrator to change it.');
    }
  }

  const service = existing ? existing.service : serviceOf(p.service);
  const name = p.name !== undefined ? trim(p.name).replace(/\s+/g, ' ') : existing?.name ?? '';
  if (name.length < 2 || name.length > 120) throw fail('Give the item a name (2 to 120 characters).');
  let priceCents: number;
  if (p.price !== undefined && p.price !== '' && p.price !== null) {
    try { priceCents = toCents(p.price); } catch { throw invalid('Enter the price as an amount, for example 150 or 99.50.'); }
    if (priceCents < 0) throw fail('The price cannot be negative.');
  } else priceCents = existing ? (toCentsOrNull(existing.price) ?? 0) : 0;
  let warranty: number | null = existing?.warranty_days ?? null;
  if (p.warrantyDays !== undefined) {
    if (p.warrantyDays === '' || p.warrantyDays === null) warranty = null;
    else {
      const w = Number(p.warrantyDays);
      if (!Number.isInteger(w) || w < 0 || w > 3650) throw fail('Warranty is a number of days between 0 and 3650.');
      warranty = w;
    }
  }
  const order = p.displayOrder !== undefined && p.displayOrder !== '' ? Number(p.displayOrder) : existing?.display_order ?? 10;
  if (!Number.isInteger(order) || order < 0 || order > 9999) throw fail('Display order is a whole number.');

  // Where it applies: a store manager's items are always their own branch's.
  let branchId: string | null; let vendorId: string | null;
  if (k) { branchId = k.branchId; vendorId = k.vendorId; }
  else if (p.branchId !== undefined) {
    branchId = trim(p.branchId) || null; vendorId = null;
    if (branchId) {
      const b = (await ctx.db.query<{ vendor_id: string }>('select vendor_id from public.branches where id = $1', [branchId])).rows[0];
      if (!b) throw fail('That branch does not exist.');
      vendorId = b.vendor_id;
    }
  } else { branchId = existing?.branch_id ?? null; vendorId = existing?.vendor_id ?? null; }

  // The stock it draws on (optional): an item of the same kiosk, or one for every kiosk.
  let stockItemId: string | null = existing?.stock_item_id ?? null;
  if (p.stockItemId !== undefined) {
    stockItemId = trim(p.stockItemId) || null;
    if (stockItemId) {
      const st = (await ctx.db.query<{ branch_id: string | null }>('select branch_id from public.kiosk_stock_items where id = $1', [stockItemId])).rows[0];
      if (!st || (st.branch_id && st.branch_id !== branchId)) throw fail('That stock item is not in this branch\'s store.');
    }
  }
  const values = {
    name, name_ar: p.nameAr !== undefined ? trim(p.nameAr) || null : existing?.name_ar ?? null,
    category: p.category !== undefined ? trim(p.category) || null : existing?.category ?? null,
    description: p.description !== undefined ? trim(p.description) || null : existing?.description ?? null,
    price: centsToDecimal(priceCents), price_editable: p.priceEditable !== undefined ? truthy(p.priceEditable) : existing?.price_editable ?? false,
    warranty_days: warranty, vendor_id: vendorId, branch_id: branchId,
    active: p.active !== undefined ? truthy(p.active) : existing?.active ?? true, display_order: order,
  };
  let id: string;
  if (existing) {
    id = existing.id;
    await ctx.db.query(
      `update public.kiosk_service_items set name=$2, name_ar=$3, category=$4, description=$5, price=$6, price_editable=$7, warranty_days=$8,
         vendor_id=$9, branch_id=$10, active=$11, display_order=$12, updated_at=now(), updated_by=$13, stock_item_id=$14 where id = $1`,
      [id, values.name, values.name_ar, values.category, values.description, values.price, values.price_editable, values.warranty_days,
        values.vendor_id, values.branch_id, values.active, values.display_order, ctx.p.name, stockItemId]);
  } else {
    id = await nextId(ctx.db, 'KSI');
    await ctx.db.query(
      `insert into public.kiosk_service_items (id, service, name, name_ar, category, description, price, price_editable, warranty_days,
         vendor_id, branch_id, active, display_order, updated_by, stock_item_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [id, service, values.name, values.name_ar, values.category, values.description, values.price, values.price_editable, values.warranty_days,
        values.vendor_id, values.branch_id, values.active, values.display_order, ctx.p.name, stockItemId]);
  }
  await audit(ctx, ACTIONS.KIOSK_SERVICE_ITEM_SAVED, 'KIOSK_SERVICE_ITEM', id, {
    oldValue: existing ? { name: existing.name, price: Number(existing.price), active: existing.active } : null,
    newValue: { service, name: values.name, price: centsToNumber(priceCents), active: values.active, branchId: values.branch_id },
    vendorId: values.vendor_id ?? undefined, branchId: values.branch_id ?? undefined,
  });
  return { ok: true, itemId: id, message: existing ? 'Saved.' : 'Item added.' };
}

/* ---------------------------------------------------------------- the jobs */

function orderView(o: OrderRow, lines?: { line_no: number; kind: string; item_id: string | null; stock_item_id: string | null; name: string; quantity: number; unit_price: string; line_total: string; warranty_days: number | null }[]) {
  const next = o.service === 'REPAIR' ? REPAIR_FLOW[o.status] ?? []
    : o.status === 'AWAITING_PAYMENT' ? ['COMPLETED', 'CANCELLED'] : o.status === 'COMPLETED' ? ['CANCELLED'] : [];
  const ox = o as OrderRow & { plan_id?: string | null; replacement?: boolean | null; product_id?: string | null; plan_used?: number | null; plan_allowed?: number | null;
    plan_expires?: Date | null; regular_price?: string | null; pos_code?: string | null; pos_name?: string | null; item_replacement_price?: string | null; plan_price?: string | null };
  return {
    orderId: o.id, service: o.service, status: o.status, statusLabel: STATUS_LABEL[o.status] ?? o.status, next,
    customerName: o.customer_name ?? '', customerPhone: formatPhone(o.customer_phone), device: o.device ?? '', imei: o.imei ?? '',
    total: centsToNumber(toCentsOrNull(o.total) ?? 0), currency: o.currency?.trim() || CURRENCY,
    paymentMethod: o.payment_method ?? '', paymentReference: o.payment_reference ?? '', paidAt: fmtDateTime(o.paid_at), notes: o.notes ?? '', remark: o.remark ?? '', statusNote: o.status_note ?? '',
    createdAt: fmtDateTime(o.created_at), updatedAt: fmtDateTime(o.updated_at), completedAt: fmtDateTime(o.completed_at),
    complaint: o.complaint ?? '', diagnosis: o.diagnosis ?? '', diagnosedBy: o.diagnosed_by ?? '', diagnosedAt: fmtDateTime(o.diagnosed_at),
    labourDescription: o.labour_description ?? '', labourPrice: o.labour_price === null ? null : centsToNumber(toCentsOrNull(o.labour_price) ?? 0),
    partsTaken: o.parts_taken, planId: ox.plan_id ?? '', replacement: !!ox.replacement, productId: ox.product_id ?? '',
    plan: ox.plan_id && ox.plan_allowed != null ? { used: ox.plan_used ?? 0, allowed: ox.plan_allowed, left: ox.plan_allowed - (ox.plan_used ?? 0),
      expires: fmtDateTime(ox.plan_expires ?? null).slice(0, 10), price: ox.plan_price == null ? null : centsToNumber(toCentsOrNull(ox.plan_price) ?? 0) } : null,
    // The product's replacement price; null = no plan, no warranty (tempered glass, camera lens).
    itemReplacementPrice: ox.item_replacement_price == null ? null : centsToNumber(toCentsOrNull(ox.item_replacement_price) ?? 0),
    regularPrice: ox.regular_price == null ? null : centsToNumber(toCentsOrNull(ox.regular_price) ?? 0),
    // The Carrefour POS item the cashier scans (owner requests 2026-12-20): every repair is 2000011095666; a protection
    // product carries its section's code (2000011095659).
    posCode: o.service === 'REPAIR' ? REPAIR_POS.code : ox.pos_code ?? '', posName: o.service === 'REPAIR' ? REPAIR_POS.name : ox.pos_name ?? '',
    staffName: o.staff_name ?? '', branchName: o.branch_name ?? '', vendorName: o.vendor_name ?? '', branchAddress: o.branch_address ?? '',
    ...(lines ? { lines: lines.map((l) => ({
      kind: l.kind, itemId: l.item_id ?? '', stockItemId: l.stock_item_id ?? '', name: l.name, quantity: l.quantity, unitPrice: centsToNumber(toCentsOrNull(l.unit_price) ?? 0),
      lineTotal: centsToNumber(toCentsOrNull(l.line_total) ?? 0), warrantyDays: l.warranty_days,
    })) } : {}),
  };
}

const ORDER_SELECT = `select o.*, u.full_name as staff_name, b.name as branch_name, b.address as branch_address, v.name as vendor_name,
    pl.replacements_used as plan_used, pl.replacements_allowed as plan_allowed, pl.expires_at as plan_expires, si.sell_price as regular_price,
    ssec.pos_code as pos_code, ssec.pos_name as pos_name, si.replacement_price as item_replacement_price, pl.replacement_price as plan_price
  from public.kiosk_orders o left join public.kiosk_protection_plans pl on pl.id = o.plan_id left join public.kiosk_stock_items si on si.id = o.stock_item_id
  left join public.kiosk_stock_sections ssec on ssec.id = si.section join public.app_users u on u.id = o.created_by_staff
  join public.branches b on b.id = o.branch_id join public.vendors v on v.id = o.vendor_id`;

async function loadOrder(ctx: Ctx, orderId: string, lock = false): Promise<OrderRow> {
  const k = kioskOf(ctx);
  const o = (await ctx.db.query<OrderRow>(`${ORDER_SELECT} where o.id = $1${lock ? ' for update of o' : ''}`, [trim(orderId)])).rows[0];
  if (!o || o.branch_id !== k.branchId) {
    if (o) deny(ctx, 'kiosk.order.branch', o.id);
    throw notFound('Order not found.');
  }
  return o;
}

async function orderLines(ctx: Ctx, orderId: string) {
  return (await ctx.db.query<{ line_no: number; kind: string; item_id: string | null; stock_item_id: string | null; name: string; quantity: number; unit_price: string; line_total: string; warranty_days: number | null }>(
    'select line_no, kind, item_id, stock_item_id, name, quantity, unit_price, line_total, warranty_days from public.kiosk_order_lines where order_id = $1 order by line_no', [orderId])).rows;
}

/**
 * Every kiosk payment is made at the partner's POS counter (owner decision 2026-12-19: "all payment is at Carrefour").
 * The kiosk prints a slip, the customer pays at the Carrefour POS, the slip comes back stamped, and the staff record
 * the POS receipt number. Qatar Mobile staff never take money.
 */
function paymentFor(v: unknown, ref: unknown): { method: string; reference: string } {
  const m = trim(String(v ?? '')).toUpperCase() || 'PARTNER_POS';
  if (m !== 'PARTNER_POS') throw fail('The customer pays at the Carrefour POS counter. Qatar Mobile staff do not take money.');
  const reference = trim(String(ref ?? ''));
  if (!reference) throw fail('Enter the Carrefour POS receipt number from the stamped slip.');
  if (reference.length > 60) throw fail('The POS receipt number is too long.');
  return { method: m, reference };
}

/** Every repair job is sold at the Carrefour checkout under one item (owner request 2026-12-20). */
export const REPAIR_POS = { code: '2000011095666', name: 'QM Electronic repair service' };

/** A screen-protection plan: three replacements within a year at a reduced price, for the same IMEI (owner decision 2026-12-19). */
export const PROTECTION_PLAN = { replacements: 3, months: 12, replacementPriceCents: 2000 };

interface PlanRow { id: string; customer_id: string; imei: string; device: string | null; expires_at: Date; replacements_allowed: number;
  replacements_used: number; replacement_price: string }

async function activePlan(ctx: Ctx, customerId: string, imei: string): Promise<PlanRow | null> {
  return (await ctx.db.query<PlanRow>(
    `select * from public.kiosk_protection_plans where customer_id = $1 and imei = $2 and expires_at > now()
        and replacements_used < replacements_allowed order by expires_at desc limit 1`, [customerId, imei])).rows[0] ?? null;
}
function planView(pl: PlanRow | null) {
  if (!pl) return null;
  return { planId: pl.id, imei: pl.imei, device: pl.device ?? '', expires: fmtDateTime(pl.expires_at).slice(0, 10), used: pl.replacements_used,
    allowed: pl.replacements_allowed, left: pl.replacements_allowed - pl.replacements_used, price: centsToNumber(toCentsOrNull(pl.replacement_price) ?? 0) };
}

/** kiosk.protectionQuote: the protection products of this kiosk's store, and the customer's plan for this IMEI. */
export async function protectionQuote(ctx: Ctx, p: { customerId?: string; imei?: string }) {
  const k = kioskOf(ctx);
  const items = (await ctx.db.query<StockRow>(
    `select s.*, coalesce(l.quantity, 0) as quantity, null as branch_name from public.kiosk_stock_items s
       join public.kiosk_stock_sections sec on sec.id = s.section and sec.kind = 'PROTECTION'
       left join public.kiosk_stock_levels l on l.stock_item_id = s.id and l.branch_id = $1
      where s.active and (s.branch_id is null or s.branch_id = $1) order by s.name`, [k.branchId])).rows;
  const imei = imeiOf(p.imei, false);
  const plan = trim(p.customerId) && imei ? planView(await activePlan(ctx, trim(p.customerId), imei)) : null;
  return { ok: true, currency: CURRENCY, items: items.map(stockView), plan, policy: PROTECTION_PLAN };
}

function imeiOf(v: unknown, required: boolean): string | null {
  const raw = trim(String(v ?? ''));
  if (!raw) { if (required) throw fail('Enter the IMEI of the customer\u2019s device (dial *#06#).'); return null; }
  const imei = normalizeImei(raw);
  if (imei && /^\d{15}$/.test(imei)) { if (!isValidImei(imei)) throw fail('That IMEI is not valid. Dial *#06# and check the 15 digits.'); return imei; }
  const serial = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (serial.length < 4 || serial.length > 30) throw fail('Enter the 15-digit IMEI or the serial number of the device.');
  return serial;
}

/** kiosk.createOrder: a repair job (received) or a screen-protection sale (paid and completed now). */
export async function createOrder(ctx: Ctx, p: {
  service?: string; customerId?: string; device?: string; imei?: string; notes?: string; paymentMethod?: string; paymentReference?: string; complaint?: string;
  lines?: { itemId?: string; quantity?: unknown; price?: unknown }[]; stockItemId?: string; productId?: string; replacement?: boolean; remark?: string;
}) {
  const k = kioskOf(ctx);
  const service = serviceOf(p.service);
  const cust = (await ctx.db.query<{ id: string; full_name: string; phone: string; status: string }>(
    'select id, full_name, phone, status from public.customers where id = $1', [trim(p.customerId)])).rows[0];
  if (!cust || cust.status !== 'ACTIVE') throw fail('Find or register the customer first.');
  if (service === 'SCREEN_PROTECTION') return createProtectionOrder(ctx, k, cust, p);
  const wanted = (p.lines ?? []).filter((l) => trim(l.itemId));
  const complaint = trim(p.complaint).slice(0, 2000);
  if (complaint.length < 3) throw fail('Write the problem as the customer describes it.');
  if (wanted.length > 20) throw fail('Twenty items at most on one order.');
  const device = trim(p.device).replace(/\s+/g, ' ').slice(0, 160);
  if (device.length < 2) throw fail('Enter the device (brand and model).');
  let imei: string | null = null;
  if (trim(p.imei)) {
    imei = normalizeImei(p.imei) ?? trim(p.imei).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!imei || imei.length < 4 || imei.length > 30) throw fail('Enter the IMEI (15 digits) or the serial number, or leave it empty.');
  }

  const ids = [...new Set(wanted.map((l) => trim(l.itemId)))];
  const items = (await ctx.db.query<ItemRow>(
    `select * from public.kiosk_service_items where id = any($1::text[]) and active and service = $2 and (branch_id is null or branch_id = $3)`,
    [ids, service, k.branchId])).rows;
  const byId = new Map(items.map((i) => [i.id, i]));
  const lines = wanted.map((l, n) => {
    const it = byId.get(trim(l.itemId));
    if (!it) throw fail('One of the items is not offered at this branch any more. Choose again.');
    const qty = l.quantity === undefined || l.quantity === '' ? 1 : Number(l.quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) throw fail('Quantity is a whole number from 1 to 99.');
    let unit = toCentsOrNull(it.price) ?? 0;
    if (it.price_editable && l.price !== undefined && l.price !== '' && l.price !== null) {
      try { unit = toCents(l.price); } catch { throw invalid(`Enter the price of "${it.name}" as an amount.`); }
      if (unit < 0) throw fail('A price cannot be negative.');
    } else if (!it.price_editable && l.price !== undefined && l.price !== '' && l.price !== null && toCentsOrNull(l.price) !== unit) {
      deny(ctx, 'kiosk.order.priceOverride', it.id);
      throw fail(`The price of "${it.name}" is set by the catalogue.`);
    }
    return { no: n + 1, item: it, qty, unit, total: unit * qty };
  });
  const totalCents = lines.reduce((a, l) => a + l.total, 0);
  const id = await nextId(ctx.db, 'KSO');
  await ctx.db.query(
    `insert into public.kiosk_orders (id, service, vendor_id, branch_id, customer_id, customer_name, customer_phone, created_by_staff, device, imei,
       status, total, currency, notes, complaint)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'RECEIVED',$11,$12,$13,$14)`,
    [id, service, k.vendorId, k.branchId, cust.id, cust.full_name, cust.phone, ctx.p.principalId, device || null, imei,
      centsToDecimal(totalCents), CURRENCY, trim(p.notes) || null, complaint || null]);
  for (const l of lines) {
    await ctx.db.query(
      `insert into public.kiosk_order_lines (order_id, line_no, item_id, name, quantity, unit_price, line_total, warranty_days, stock_item_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [id, l.no, l.item.id, l.item.name, l.qty, centsToDecimal(l.unit), centsToDecimal(l.total), l.item.warranty_days, l.item.stock_item_id]);
  }
  await audit(ctx, ACTIONS.KIOSK_ORDER_CREATED, 'KIOSK_ORDER', id, {
    newValue: centsToNumber(totalCents), vendorId: k.vendorId, branchId: k.branchId,
    details: { service, customerId: cust.id, items: lines.map((l) => `${l.qty} x ${l.item.name}`) },
  });
  const o = await loadOrder(ctx, id);
  return { ok: true, order: orderView(o, await orderLines(ctx, id)),
    message: 'Job card opened. Print it for the customer, then diagnose the device.' };
}

/**
 * A screen-protection order (owner decision 2026-12-19): the product from this kiosk's store, the customer's device from
 * the catalogue (or written by hand), and its IMEI. A customer whose plan covers this IMEI gets a replacement at the plan's
 * price. The kiosk prints a payment slip; the stock leaves and the plan starts only once the slip comes back paid.
 */
async function createProtectionOrder(ctx: Ctx, k: { vendorId: string; branchId: string }, cust: { id: string; full_name: string; phone: string },
  p: { stockItemId?: string; productId?: string; device?: string; imei?: string; notes?: string; replacement?: boolean; remark?: string }) {
  const st = (await ctx.db.query<StockRow & { kind: string }>(
    `select s.*, coalesce(l.quantity, 0) as quantity, null as branch_name, sec.kind from public.kiosk_stock_items s
       join public.kiosk_stock_sections sec on sec.id = s.section
       left join public.kiosk_stock_levels l on l.stock_item_id = s.id and l.branch_id = $2
      where s.id = $1`, [trim(p.stockItemId), k.branchId])).rows[0];
  if (!st || !st.active || st.kind !== 'PROTECTION' || (st.branch_id && st.branch_id !== k.branchId)) throw fail('Choose the protection product.');
  if (Number(st.quantity) < 1) throw fail(`"${st.name}" is out of stock at this branch.`);
  let device = trim(p.device).replace(/\s+/g, ' ').slice(0, 160);
  let productId: string | null = null;
  if (trim(p.productId)) {
    const pr = (await ctx.db.query<{ id: string; model: string; brand: string }>(
      'select p.id, p.model, b.name as brand from public.products p join public.brands b on b.id = p.brand_id where p.id = $1', [trim(p.productId)])).rows[0];
    if (!pr) throw fail('Choose the customer\u2019s device again.');
    productId = pr.id; device = `${pr.brand} ${pr.model}`;
  }
  if (device.length < 2) throw fail('Choose the customer\u2019s device, or write it by hand.');
  const imei = imeiOf(p.imei, true) as string;
  let unit = toCentsOrNull(st.sell_price) ?? 0;
  let planId: string | null = null;
  if (p.replacement) {
    if (st.replacement_price == null) throw fail(`"${st.name}" has no replacement plan (no warranty). Sell it at its price.`);
    const plan = await activePlan(ctx, cust.id, imei);
    if (!plan) throw fail('This customer has no protection plan with replacements left for this IMEI.');
    unit = toCentsOrNull(plan.replacement_price) ?? PROTECTION_PLAN.replacementPriceCents;
    planId = plan.id;
  }
  const id = await nextId(ctx.db, 'KSO');
  await ctx.db.query(
    `insert into public.kiosk_orders (id, service, vendor_id, branch_id, customer_id, customer_name, customer_phone, created_by_staff, device, imei,
       status, total, currency, notes, stock_item_id, product_id, plan_id, replacement, remark)
     values ($1,'SCREEN_PROTECTION',$2,$3,$4,$5,$6,$7,$8,$9,'AWAITING_PAYMENT',$10,$11,$12,$13,$14,$15,$16,$17)`,
    [id, k.vendorId, k.branchId, cust.id, cust.full_name, cust.phone, ctx.p.principalId, device, imei, centsToDecimal(unit), CURRENCY,
      trim(p.notes) || null, st.id, productId, planId, !!p.replacement, remarkOf(p.remark)]);
  await ctx.db.query(
    `insert into public.kiosk_order_lines (order_id, line_no, kind, item_id, name, quantity, unit_price, line_total, stock_item_id)
     values ($1, 1, 'ITEM', null, $2, 1, $3, $3, $4)`,
    [id, (p.replacement ? 'Replacement \u00b7 ' : '') + st.name, centsToDecimal(unit), st.id]);
  await audit(ctx, ACTIONS.KIOSK_ORDER_CREATED, 'KIOSK_ORDER', id, {
    newValue: centsToNumber(unit), vendorId: k.vendorId, branchId: k.branchId,
    details: { service: 'SCREEN_PROTECTION', customerId: cust.id, item: st.name, imei, replacement: !!p.replacement, planId: planId ?? undefined },
  });
  const o = await loadOrder(ctx, id);
  return { ok: true, order: orderView(o, await orderLines(ctx, id)),
    message: 'Order opened. Print the slip: the customer pays at the Carrefour POS and brings the stamped slip back.' };
}

/**
 * kiosk.repairItems: what a repair can be billed with (owner request 2026-12-29) — the service items (no stock), the parts of
 * this branch's store, and the repairs of the price list. Screen protection is sold on its own screen.
 */
export async function repairItems(ctx: Ctx) {
  const k = kioskOf(ctx);
  const stock = (await ctx.db.query<{ id: string; name: string; sku: string | null; sell_price: string; kind: string; quantity: number; section_name: string }>(
    `select s.id, s.name, s.sku, s.sell_price, sec.kind, sec.name as section_name, coalesce(l.quantity, 0) as quantity from public.kiosk_stock_items s
       join public.kiosk_stock_sections sec on sec.id = s.section and sec.active and sec.kind <> 'PROTECTION'
       left join public.kiosk_stock_levels l on l.stock_item_id = s.id and l.branch_id = $1
      where s.active and (s.branch_id is null or s.branch_id = $1) order by (sec.kind = 'SERVICE') desc, sec.display_order, s.name`, [k.branchId])).rows;
  const list = (await ctx.db.query<ItemRow>(
    `select * from public.kiosk_service_items where service = 'REPAIR' and active and (branch_id is null or branch_id = $1) order by display_order, name`, [k.branchId])).rows;
  const price = (v: string) => centsToNumber(toCentsOrNull(v) ?? 0);
  const service = stock.filter((s) => s.kind === 'SERVICE'); const parts = stock.filter((s) => s.kind !== 'SERVICE');
  const view = (s: (typeof stock)[number], type: string) => ({ type, stockItemId: s.id, itemId: '', name: s.name, sku: s.sku ?? '', group: s.section_name,
    price: price(s.sell_price), fixed: false, quantity: type === 'SERVICE' ? null : Number(s.quantity) });
  return { ok: true, currency: CURRENCY, items: [
    ...service.map((s) => view(s, 'SERVICE')),
    ...list.map((i) => ({ type: 'REPAIR', stockItemId: '', itemId: i.id, name: i.name, sku: '', group: 'Price list', price: price(i.price), fixed: !i.price_editable, quantity: null })),
    ...parts.map((s) => view(s, 'PART')),
  ] };
}

const remarkOf = (v: unknown): string | null => trim(String(v ?? '')).slice(0, 1000) || null;

/**
 * kiosk.diagnoseOrder: the technician examined the device. The job card gets the diagnosis and its lines. Every line is an item
 * chosen from the list, never free text (owner request 2026-12-29), with the amount the staff enter: a service item (no quantity,
 * no stock), a part of this branch's store, or a repair of the price list at its price. A part at 0 is included in the service:
 * it leaves the store and is not printed. The remark is internal. It can be revised until the customer agrees.
 */
export async function diagnoseOrder(ctx: Ctx, p: {
  orderId: string; diagnosis?: string; remark?: string;
  lines?: { stockItemId?: string; itemId?: string; quantity?: unknown; amount?: unknown }[];
}) {
  const k = kioskOf(ctx);
  const o = await loadOrder(ctx, p.orderId, true);
  if (o.service !== 'REPAIR') throw fail('Only a repair job card is diagnosed.');
  if (o.status !== 'RECEIVED' && o.status !== 'DIAGNOSED') throw fail('The customer has already agreed to this job card.');
  const diagnosis = trim(p.diagnosis).slice(0, 2000);
  if (diagnosis.length < 3) throw fail('Write the diagnosis.');

  const want = p.lines ?? [];
  if (!want.length) throw fail('Choose the item from the list. For a service or a diagnosis only, choose "Service". If you do not see the list, refresh the page.');
  if (want.length > 30) throw fail('Thirty items at most.');
  const stock = new Map((await ctx.db.query<{ id: string; name: string; branch_id: string | null; active: boolean; kind: string }>(
    `select s.id, s.name, s.branch_id, s.active and sec.active as active, sec.kind from public.kiosk_stock_items s join public.kiosk_stock_sections sec on sec.id = s.section
      where s.id = any($1::text[])`, [want.map((x) => trim(x.stockItemId)).filter(Boolean)])).rows.map((r) => [r.id, r]));
  const list = new Map((await ctx.db.query<ItemRow>(
    `select * from public.kiosk_service_items where id = any($1::text[]) and active and service = 'REPAIR' and (branch_id is null or branch_id = $2)`,
    [want.map((x) => trim(x.itemId)).filter(Boolean), k.branchId])).rows.map((r) => [r.id, r]));

  const lines: { kind: string; itemId: string | null; stockItemId: string | null; name: string; qty: number; unit: number; warranty: number | null }[] = [];
  for (const [n, x] of want.entries()) {
    const at = `Line ${n + 1}: `;
    const st = trim(x.stockItemId) ? stock.get(trim(x.stockItemId)) : undefined;
    const it = !trim(x.stockItemId) && trim(x.itemId) ? list.get(trim(x.itemId)) : undefined;
    if (!trim(x.stockItemId) && !trim(x.itemId)) throw fail(at + 'choose the item from the list.');
    if (st ? !st.active || (!!st.branch_id && st.branch_id !== k.branchId) : !it) throw fail(at + 'this item is not offered at this branch. Choose again.');
    if (st?.kind === 'PROTECTION') throw fail(`${at}"${st.name}" is sold under Screen protection.`);
    const isPart = !!st && st.kind !== 'SERVICE';
    const qty = !isPart || x.quantity === undefined || x.quantity === '' ? 1 : Number(x.quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) throw fail(at + 'the quantity is a whole number from 1 to 99.');
    const name = st?.name ?? it!.name;
    let unit: number;
    if (it && !it.price_editable) unit = toCentsOrNull(it.price) ?? 0;
    else {
      if (x.amount === undefined || x.amount === null || trim(String(x.amount)) === '') throw fail(`${at}enter the amount for "${name}".`);
      try { unit = toCents(x.amount); } catch { throw invalid(`${at}enter the amount for "${name}" as a number.`); }
      if (unit < 0) throw fail(at + 'the amount cannot be negative.');
    }
    lines.push({ kind: isPart ? 'PART' : 'ITEM', itemId: it?.id ?? null, stockItemId: st?.id ?? it?.stock_item_id ?? null, name, qty, unit, warranty: it?.warranty_days ?? null });
  }
  const total = lines.reduce((a, l) => a + l.unit * l.qty, 0);
  if (total <= 0) throw fail('Enter the amount the customer pays.');

  await ctx.db.query('delete from public.kiosk_order_lines where order_id = $1', [o.id]);
  let n = 0;
  for (const l of lines) {
    n += 1;
    await ctx.db.query(
      `insert into public.kiosk_order_lines (order_id, line_no, kind, item_id, stock_item_id, name, quantity, unit_price, line_total, warranty_days)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [o.id, n, l.kind, l.itemId, l.stockItemId, l.name, l.qty, centsToDecimal(l.unit), centsToDecimal(l.unit * l.qty), l.warranty]);
  }
  await ctx.db.query(
    `update public.kiosk_orders set status = 'DIAGNOSED', diagnosis = $2, diagnosed_by = $3, diagnosed_at = now(), labour_description = null,
       labour_price = null, total = $4, remark = case when $5 then $6 else remark end, updated_at = now() where id = $1`,
    [o.id, diagnosis, ctx.p.name, centsToDecimal(total), p.remark !== undefined, remarkOf(p.remark)]);
  await audit(ctx, ACTIONS.KIOSK_ORDER_STATUS, 'KIOSK_ORDER', o.id, {
    oldValue: o.status, newValue: 'DIAGNOSED', vendorId: k.vendorId, branchId: k.branchId,
    details: { total: centsToNumber(total), items: lines.map((l) => `${l.qty} x ${l.name} @ ${centsToDecimal(l.unit)}`) },
  });
  const nx = await loadOrder(ctx, o.id);
  return { ok: true, order: orderView(nx, await orderLines(ctx, o.id)), message: 'Diagnosis saved. Show the customer the price.' };
}

/** kiosk.orders: this kiosk's jobs of the last 60 days (open repairs first). */
export async function kioskOrders(ctx: Ctx, p: { service?: string }) {
  const k = kioskOf(ctx);
  const service = p.service ? serviceOf(p.service) : null;
  const rows = (await ctx.db.query<OrderRow>(
    `${ORDER_SELECT} where o.branch_id = $1 and ($2::text is null or o.service = $2) and o.created_at > now() - interval '60 days'
      order by (o.status in ('RECEIVED','IN_PROGRESS','READY')) desc, o.created_at desc limit 200`, [k.branchId, service])).rows;
  return { ok: true, currency: CURRENCY, orders: rows.map((o) => orderView(o)) };
}

export async function kioskOrder(ctx: Ctx, p: { orderId: string }) {
  const o = await loadOrder(ctx, p.orderId);
  return { ok: true, order: orderView(o, await orderLines(ctx, o.id)) };
}

/** The cost of what was sold, kept on the sale: the sales analysis does not change when the item is bought at another price later. */
async function keepCosts(ctx: Ctx, orderId: string) {
  await ctx.db.query(`update public.kiosk_order_lines l set unit_cost = s.unit_cost from public.kiosk_stock_items s
    where l.order_id = $1 and s.id = l.stock_item_id and l.unit_cost is null`, [orderId]);
}

/** kiosk.updateOrder: the next step of a repair; delivered means paid. A completed sale can only be cancelled (refund). */
export async function updateOrder(ctx: Ctx, p: { orderId: string; status?: string; note?: string; paymentMethod?: string; paymentReference?: string; finalPrice?: unknown }) {
  const k = kioskOf(ctx);
  const o = await loadOrder(ctx, p.orderId, true);
  const to = trim(p.status).toUpperCase();
  const allowed = o.service === 'REPAIR' ? REPAIR_FLOW[o.status] ?? []
    : o.status === 'AWAITING_PAYMENT' ? ['COMPLETED', 'CANCELLED'] : o.status === 'COMPLETED' ? ['CANCELLED'] : [];
  if (!allowed.includes(to)) throw fail(`This order is "${STATUS_LABEL[o.status] ?? o.status}" and cannot move to "${STATUS_LABEL[to] ?? to}".`);
  if (to === 'CANCELLED' && o.service === 'SCREEN_PROTECTION' && o.status === 'COMPLETED' && ctx.p.role !== ROLES.STORE_MANAGER) {
    deny(ctx, 'kiosk.order.refund', o.id);
    throw fail('Only a store manager can cancel a completed sale.');
  }
  const note = trim(p.note);
  if (to === 'CANCELLED' && !note) throw fail('Say why the order is cancelled.');
  let total = toCentsOrNull(o.total) ?? 0;
  let payment: string | null = o.payment_method;
  let paymentRef: string | null = o.payment_reference;
  let paidAt: Date | null = o.paid_at;
  // Protection paid at the Carrefour POS: the product leaves the store and the plan starts (or one replacement is used).
  if (to === 'COMPLETED' && o.service === 'SCREEN_PROTECTION') {
    const pay = paymentFor(p.paymentMethod, p.paymentReference);
    const ord = o as OrderRow & { stock_item_id?: string | null; plan_id?: string | null; replacement?: boolean };
    if (ord.stock_item_id) await moveStock(ctx, k.branchId, ord.stock_item_id, -1, 'SALE', { orderId: o.id, refuseShort: true });
    let planId = ord.plan_id ?? null;
    if (ord.replacement && planId) {
      const r = await ctx.db.query('update public.kiosk_protection_plans set replacements_used = replacements_used + 1 where id = $1 and replacements_used < replacements_allowed and expires_at > now()', [planId]);
      if (!r.rowCount) throw fail('The protection plan has no replacement left for this IMEI.');
    } else if (o.imei && (o as OrderRow & { item_replacement_price?: string | null }).item_replacement_price != null) {
      // Only a product with a replacement price starts a plan (tempered glass and lens protectors have none: no warranty).
      const repPrice = (o as OrderRow & { item_replacement_price?: string | null }).item_replacement_price as string;
      planId = await nextId(ctx.db, 'KPP');
      await ctx.db.query(
        `insert into public.kiosk_protection_plans (id, customer_id, imei, device, stock_item_id, first_order_id, branch_id, expires_at, replacements_allowed, replacement_price)
         values ($1,$2,$3,$4,$5,$6,$7, now() + make_interval(months => $8), $9, $10)`,
        [planId, o.customer_id, o.imei, o.device, ord.stock_item_id ?? null, o.id, k.branchId, PROTECTION_PLAN.months, PROTECTION_PLAN.replacements, repPrice]);
      await audit(ctx, ACTIONS.KIOSK_PROTECTION_PLAN, 'KIOSK_ORDER', o.id, { newValue: planId, vendorId: k.vendorId, branchId: k.branchId, details: { imei: o.imei } });
    }
    await ctx.db.query(`update public.kiosk_orders set status = 'COMPLETED', payment_method = $2, payment_reference = $3, paid_at = now(), completed_at = now(),
        parts_taken = true, plan_id = $4, updated_at = now() where id = $1`, [o.id, pay.method, pay.reference, planId]);
    await keepCosts(ctx, o.id);
    await audit(ctx, ACTIONS.KIOSK_ORDER_STATUS, 'KIOSK_ORDER', o.id, { oldValue: o.status, newValue: to, vendorId: k.vendorId, branchId: k.branchId,
      details: { paymentReference: pay.reference, planId: planId ?? undefined } });
    const done = await loadOrder(ctx, o.id);
    return { ok: true, order: orderView(done, await orderLines(ctx, o.id)), message: 'Paid at the Carrefour POS. Fit the protection and print the receipt.' };
  }
  if (to === 'DELIVERED') {
    const pay = paymentFor(p.paymentMethod, p.paymentReference);
    payment = pay.method; paymentRef = pay.reference;
    paidAt = new Date();
    // A quoted repair can be settled at its final price when it is collected.
    if (p.finalPrice !== undefined && p.finalPrice !== '' && p.finalPrice !== null) {
      let f: number;
      try { f = toCents(p.finalPrice); } catch { throw invalid('Enter the final price as an amount.'); }
      if (f < 0) throw fail('The price cannot be negative.');
      if (f !== total) {
        const editable = (await ctx.db.query('select 1 from public.kiosk_order_lines l join public.kiosk_service_items i on i.id = l.item_id where l.order_id = $1 and i.price_editable limit 1', [o.id])).rowCount;
        if (!editable && ctx.p.role !== ROLES.STORE_MANAGER) { deny(ctx, 'kiosk.order.finalPrice', o.id); throw fail('Only a store manager can change the price of this repair.'); }
        if (!note) throw fail('Say why the final price is different.');
        total = f;
      }
    }
  }
  if (to === 'DELIVERED') await keepCosts(ctx, o.id);
  const done = to === 'DELIVERED' || to === 'CANCELLED';
  let partsTaken = o.parts_taken;
  // The customer agreed: the parts on the job card leave the store.
  if (to === 'IN_PROGRESS' && !o.parts_taken) {
    const parts = (await ctx.db.query<{ stock_item_id: string; quantity: number; name: string }>(
      'select stock_item_id, quantity, name from public.kiosk_order_lines where order_id = $1 and stock_item_id is not null', [o.id])).rows;
    for (const t of parts) await moveStock(ctx, k.branchId, t.stock_item_id, -t.quantity, 'REPAIR', { orderId: o.id, refuseShort: true, label: t.name });
    partsTaken = true;
  }
  // A refunded protection gives back its replacement, or ends the plan it started.
  if (to === 'CANCELLED' && o.service === 'SCREEN_PROTECTION' && o.status === 'COMPLETED') {
    const ord = o as OrderRow & { plan_id?: string | null; replacement?: boolean };
    if (ord.plan_id && ord.replacement) await ctx.db.query('update public.kiosk_protection_plans set replacements_used = greatest(replacements_used - 1, 0) where id = $1', [ord.plan_id]);
    else if (ord.plan_id) await ctx.db.query('update public.kiosk_protection_plans set expires_at = now() where id = $1 and first_order_id = $2', [ord.plan_id, o.id]);
  }
  // A cancelled order puts what it took back into the store.
  if (to === 'CANCELLED' && o.parts_taken) {
    const taken = (await ctx.db.query<{ stock_item_id: string; quantity: number }>(
      'select stock_item_id, quantity from public.kiosk_order_lines where order_id = $1 and stock_item_id is not null', [o.id])).rows;
    for (const t of taken) await moveStock(ctx, k.branchId, t.stock_item_id, t.quantity, 'CANCELLED', { orderId: o.id, note: note || undefined });
  }
  await ctx.db.query(
    `update public.kiosk_orders set status = $2, status_note = coalesce($3, status_note), payment_method = $4, paid_at = $5, total = $6,
       completed_at = case when $7 then now() else completed_at end, parts_taken = $8 and $2 <> 'CANCELLED', payment_reference = $9, updated_at = now() where id = $1`,
    [o.id, to, note || null, payment, paidAt, centsToDecimal(total), done, partsTaken, paymentRef]);
  await audit(ctx, ACTIONS.KIOSK_ORDER_STATUS, 'KIOSK_ORDER', o.id, {
    oldValue: o.status, newValue: to, vendorId: k.vendorId, branchId: k.branchId,
    details: { note: note || undefined, paymentMethod: to === 'DELIVERED' ? payment : undefined, total: centsToNumber(total) },
  });
  const n = await loadOrder(ctx, o.id);
  return { ok: true, order: orderView(n, await orderLines(ctx, o.id)), message: `${STATUS_LABEL[to]}.` };
}

/* ---------------------------------------------------------------- the stores (owner decision 2026-12-19) */
/*
 * One store per branch, in sections. Only the stock manager (and the platform owner) changes stock: buys, transfers,
 * counts, and hands received devices over to Qatar Mobile. A kiosk sees its own store; a sale or a repair takes from it.
 */

const SECTION_LABEL: Record<string, string> = { RECEIVED_DEVICES: 'Received devices', SPARE_PARTS: 'Spare parts', PROTECTION: 'Protection and packaging' };
export const COLLECTIONS = ['SMARTPHONE', 'TABLET', 'WATCH', 'LAPTOP', 'AUDIO', 'OTHER'] as const;
const COLLECTION_LABEL: Record<string, string> = { SMARTPHONE: 'Smartphones', TABLET: 'Tablets', WATCH: 'Smartwatches', LAPTOP: 'Laptops', AUDIO: 'Headphones & earbuds', OTHER: 'Gaming & other' };

interface StockRow {
  id: string; section: string; name: string; sku: string | null; category: string | null; unit_cost: string | null; low_stock_level: number; sell_price: string;
  vendor_id: string | null; branch_id: string | null; active: boolean; updated_at: Date; updated_by: string | null;
  section_kind?: string | null; brand_id?: string | null; collection?: string | null; model?: string | null; replacement_price?: string | null;
  quantity?: number | null; branch_name?: string | null; section_name?: string | null; brand_name?: string | null; pos_code?: string | null; pos_name?: string | null;
}

function stockView(r: StockRow) {
  const q = Number(r.quantity ?? 0);
  return {
    stockItemId: r.id, section: r.section, sectionLabel: r.section_name ?? SECTION_LABEL[r.section] ?? r.section, name: r.name, sku: r.sku ?? '',
    category: r.category ?? '', brandId: r.brand_id ?? '', brand: r.brand_name ?? '', collection: r.collection ?? '',
    collectionLabel: r.collection ? COLLECTION_LABEL[r.collection] ?? r.collection : '', model: r.model ?? '',
    posCode: r.pos_code ?? '', posName: r.pos_name ?? '',
    replacementPrice: r.replacement_price == null ? null : centsToNumber(toCentsOrNull(r.replacement_price) ?? 0),
    unitCost: r.unit_cost === null ? null : centsToNumber(toCentsOrNull(r.unit_cost) ?? 0),
    sellPrice: centsToNumber(toCentsOrNull(r.sell_price) ?? 0), lowStockLevel: r.low_stock_level, quantity: q, low: r.section_kind !== 'SERVICE' && q <= r.low_stock_level,
    // A service has no quantity: it is not purchased, counted or moved (owner request 2026-12-29).
    isService: r.section_kind === 'SERVICE', scope: r.branch_id ? 'KIOSK' : 'ALL',
    branchId: r.branch_id ?? '', branchName: r.branch_name ?? '', active: r.active, updatedAt: fmtDateTime(r.updated_at),
  };
}
const ITEM_JOINS = `left join public.kiosk_stock_sections sec on sec.id = s.section left join public.brands br on br.id = s.brand_id`;
const ITEM_COLS = `s.*, sec.name as section_name, sec.kind as section_kind, sec.pos_code as pos_code, sec.pos_name as pos_name, br.name as brand_name`;

/** A service item is only billed: it never enters or leaves a store. */
export const noStock = (name: string) => `"${name}" is a service: it has no quantity and is not purchased or counted.`;
async function refuseServices(ctx: Ctx, ids: string[]) {
  const r = (await ctx.db.query<{ name: string }>(`select s.name from public.kiosk_stock_items s join public.kiosk_stock_sections sec on sec.id = s.section
    where s.id = any($1::text[]) and sec.kind = 'SERVICE' limit 1`, [ids])).rows[0];
  if (r) throw fail(noStock(r.name));
}

/** One stock movement: the level changes and the movement is recorded, in the caller's transaction. */
export async function moveStock(ctx: Ctx, branchId: string, stockItemId: string, change: number, reason: string,
  o: { orderId?: string; note?: string; refuseShort?: boolean; label?: string; refId?: string } = {}) {
  if (!change) return 0;
  const svc = (await ctx.db.query<{ name: string }>(`select s.name from public.kiosk_stock_items s join public.kiosk_stock_sections sec on sec.id = s.section
    where s.id = $1 and sec.kind = 'SERVICE'`, [stockItemId])).rows[0];
  if (svc) {
    if (reason === 'REPAIR' || reason === 'CANCELLED') return 0;
    throw fail(noStock(svc.name));
  }
  await ctx.db.query(
    `insert into public.kiosk_stock_levels (branch_id, stock_item_id, quantity) values ($1, $2, 0) on conflict (branch_id, stock_item_id) do nothing`,
    [branchId, stockItemId]);
  const cur = (await ctx.db.query<{ quantity: number }>(
    'select quantity from public.kiosk_stock_levels where branch_id = $1 and stock_item_id = $2 for update', [branchId, stockItemId])).rows[0]!;
  const after = cur.quantity + change;
  if (after < 0 && o.refuseShort) throw fail(`Not enough "${o.label ?? 'stock'}" in the store (${cur.quantity} left).`);
  if (after < 0) throw fail(`The store cannot go below zero (${cur.quantity} left).`);
  await ctx.db.query('update public.kiosk_stock_levels set quantity = $3, updated_at = now() where branch_id = $1 and stock_item_id = $2',
    [branchId, stockItemId, after]);
  await ctx.db.query(
    `insert into public.kiosk_stock_moves (branch_id, stock_item_id, change, quantity_after, reason, order_id, note, created_by, ref_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [branchId, stockItemId, change, after, reason, o.orderId ?? null, o.note ?? null, ctx.p.name, o.refId ?? null]);
  return after;
}

/** The sections; those of a store leave out the services, which have no stock. */
async function sectionsList(ctx: Ctx, includeInactive = false) {
  return (await ctx.db.query<{ id: string; name: string; kind: string; display_order: number; active: boolean; pos_code: string | null; pos_name: string | null }>(
    `select id, name, kind, display_order, active, pos_code, pos_name from public.kiosk_stock_sections ${includeInactive ? '' : 'where active'} order by display_order, name`)).rows
    .map((r) => ({ sectionId: r.id, name: r.name, kind: r.kind, displayOrder: r.display_order, active: r.active, posCode: r.pos_code ?? '', posName: r.pos_name ?? '' }));
}

const RECEIVED_SQL = `select id, brand_snapshot, model_snapshot, storage_snapshot, color_snapshot, imei, status, device_received_at, final_customer_value, customer_name
  from public.trade_ins where branch_id = $1 and device_received and collected_at is null order by device_received_at desc nulls last limit 300`;
function receivedView(r: { id: string; brand_snapshot: string | null; model_snapshot: string | null; storage_snapshot: string | null; color_snapshot: string | null;
  imei: string | null; status: string; device_received_at: Date | null; final_customer_value: string | null; customer_name: string | null }) {
  return {
    tradeInId: r.id, device: [r.brand_snapshot, r.model_snapshot, r.storage_snapshot].filter(Boolean).join(' '), color: r.color_snapshot ?? '',
    imei: r.imei ?? '', status: r.status, statusLabel: r.status.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()),
    receivedAt: fmtDateTime(r.device_received_at), value: centsToNumber(toCentsOrNull(r.final_customer_value) ?? 0), customer: r.customer_name ?? '',
  };
}

async function storeItems(ctx: Ctx, branchId: string, section: string) {
  return (await ctx.db.query<StockRow>(
    `select ${ITEM_COLS}, coalesce(l.quantity, 0) as quantity, null as branch_name from public.kiosk_stock_items s ${ITEM_JOINS}
       left join public.kiosk_stock_levels l on l.stock_item_id = s.id and l.branch_id = $1
      where (s.branch_id is null or s.branch_id = $1) and s.section = $2 and (s.active or coalesce(l.quantity, 0) <> 0)
      order by br.name nulls first, s.name`, [branchId, section])).rows;
}

/** kiosk.stock: this kiosk's store, read only. RECEIVED_DEVICES lists the trade-in devices received at this kiosk. */
export async function kioskStock(ctx: Ctx, p: { section?: string }) {
  const k = kioskOf(ctx);
  const sections = (await sectionsList(ctx)).filter((x) => x.kind !== 'SERVICE');
  const section = trim(p.section).toUpperCase() === 'RECEIVED_DEVICES' ? 'RECEIVED_DEVICES' : (trim(p.section) || sections[0]?.sectionId || 'SPARE_PARTS');
  if (section === 'RECEIVED_DEVICES') {
    const rows = (await ctx.db.query<Parameters<typeof receivedView>[0]>(RECEIVED_SQL, [k.branchId])).rows;
    return { ok: true, section, sectionLabel: SECTION_LABEL.RECEIVED_DEVICES, sections, currency: CURRENCY, devices: rows.map(receivedView) };
  }
  const sec = sections.find((x) => x.sectionId === section);
  if (!sec) throw invalid('Choose a section of the store.');
  return { ok: true, section, sectionLabel: sec.name, sections, currency: CURRENCY, items: (await storeItems(ctx, k.branchId, section)).map(stockView), canManage: false };
}

/** kiosk.stockMoves: the last movements of this kiosk's store (one item, or all). */
export async function kioskStockMoves(ctx: Ctx, p: { stockItemId?: string }) {
  const k = kioskOf(ctx);
  return movesOf(ctx, k.branchId, trim(p.stockItemId) || null);
}

async function movesOf(ctx: Ctx, branchId: string | null, stockItemId: string | null) {
  const rows = (await ctx.db.query<{ id: string; name: string; change: number; quantity_after: number; reason: string; order_id: string | null; ref_id: string | null;
    note: string | null; created_by: string | null; created_at: Date; branch_name: string }>(
    `select m.id, s.name, m.change, m.quantity_after, m.reason, m.order_id, m.ref_id, m.note, m.created_by, m.created_at, b.name as branch_name
       from public.kiosk_stock_moves m join public.kiosk_stock_items s on s.id = m.stock_item_id join public.branches b on b.id = m.branch_id
      where ($1::text is null or m.branch_id = $1) and ($2::text is null or m.stock_item_id = $2) order by m.id desc limit 300`, [branchId, stockItemId])).rows;
  return { ok: true, moves: rows.map((m) => ({ name: m.name, change: m.change, quantityAfter: m.quantity_after, reason: m.reason, store: m.branch_name,
    orderId: m.order_id ?? '', ref: m.ref_id ?? m.order_id ?? '', note: m.note ?? '', by: m.created_by ?? '', at: fmtDateTime(m.created_at) })) };
}

/* ---------- the stock manager ---------- */

function stockManager(ctx: Ctx) {
  if (!STOCK_MANAGERS.includes(ctx.p.role)) { deny(ctx, 'stock.manager', ctx.p.role); throw forbidden(); }
}
/** Sees every store, transfers and counts: the supervisor as well (owner request 2026-12-30). */
function stockOverseer(ctx: Ctx) {
  if (!STOCK_OVERSEERS.includes(ctx.p.role)) { deny(ctx, 'stock.overseer', ctx.p.role); throw forbidden(); }
}
async function storeOf(ctx: Ctx, branchId: unknown): Promise<{ branchId: string; vendorId: string; name: string }> {
  stockOverseer(ctx);
  const r = (await ctx.db.query<{ branch_id: string; name: string; vendor_id: string; active: boolean }>(
    `select s.branch_id, s.name, b.vendor_id, s.active from public.kiosk_stores s join public.branches b on b.id = s.branch_id where s.branch_id = $1`,
    [trim(String(branchId ?? ''))])).rows[0];
  if (!r) throw fail('Choose a store.');
  if (!r.active) throw fail(`The store "${r.name}" is closed. Open it first.`);
  return { branchId: r.branch_id, vendorId: r.vendor_id, name: r.name };
}
function qtyOf(v: unknown, what = 'quantity', min = 1): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > 100000) throw fail(`Enter the ${what} as a whole number${min > 0 ? ' above zero' : ''}.`);
  return n;
}
function moneyOrNull(v: unknown, what: string): number | null {
  if (v === undefined || v === null || v === '') return null;
  let c: number; try { c = toCents(v); } catch { throw invalid(`Enter the ${what} as an amount.`); }
  if (c < 0) throw fail(`The ${what} cannot be negative.`);
  return c;
}

/** stock.stores: the stores, and every branch a store can be opened at. */
export async function stockStores(ctx: Ctx) {
  stockOverseer(ctx);
  const stores = (await ctx.db.query<{ branch_id: string; name: string; active: boolean; branch_name: string; vendor_name: string; created_at: Date }>(
    `select s.branch_id, s.name, s.active, b.name as branch_name, v.name as vendor_name, s.created_at from public.kiosk_stores s
       join public.branches b on b.id = s.branch_id join public.vendors v on v.id = b.vendor_id order by v.name, b.name`)).rows;
  const branches = (await ctx.db.query<{ id: string; name: string; vendor_name: string }>(
    `select b.id, b.name, v.name as vendor_name from public.branches b join public.vendors v on v.id = b.vendor_id
      where b.active and not exists (select 1 from public.kiosk_stores s where s.branch_id = b.id) order by v.name, b.name`)).rows;
  return {
    ok: true,
    stores: stores.map((s) => ({ branchId: s.branch_id, name: s.name, active: s.active, branch: s.branch_name, vendor: s.vendor_name, opened: fmtDateTime(s.created_at) })),
    branches: branches.map((b) => ({ branchId: b.id, name: b.name, vendor: b.vendor_name })),
  };
}

/** stock.saveStore: open a store at a branch, rename it, close or reopen it. */
export async function saveStore(ctx: Ctx, p: { branchId?: string; name?: string; active?: boolean }) {
  stockManager(ctx);
  const branchId = trim(p.branchId);
  const b = (await ctx.db.query<{ id: string; name: string; vendor_id: string }>('select id, name, vendor_id from public.branches where id = $1', [branchId])).rows[0];
  if (!b) throw fail('Choose the branch.');
  const ex = (await ctx.db.query<{ name: string; active: boolean }>('select name, active from public.kiosk_stores where branch_id = $1 for update', [branchId])).rows[0];
  const name = trim(p.name).replace(/\s+/g, ' ') || ex?.name || `${b.name} store`;
  if (name.length < 2 || name.length > 120) throw fail('Give the store a name (2 to 120 characters).');
  const active = p.active === undefined ? ex?.active ?? true : !!p.active;
  if (ex && !active) {
    const left = (await ctx.db.query<{ n: number }>('select coalesce(sum(quantity),0)::int as n from public.kiosk_stock_levels where branch_id = $1', [branchId])).rows[0]!.n;
    if (left > 0) throw fail(`The store still holds ${left} item${left === 1 ? '' : 's'}. Transfer them before closing it.`);
  }
  await ctx.db.query(`insert into public.kiosk_stores (branch_id, name, active, created_by) values ($1,$2,$3,$4)
    on conflict (branch_id) do update set name = excluded.name, active = excluded.active`, [branchId, name, active, ctx.p.principalId]);
  await audit(ctx, ACTIONS.KIOSK_STORE_SAVED, 'BRANCH', branchId, { newValue: { name, active }, vendorId: b.vendor_id, branchId });
  return { ok: true, message: ex ? 'Store saved.' : `Store opened at ${b.name}.` };
}

/** stock.sections: the store sections. */
export async function stockSections(ctx: Ctx) {
  stockOverseer(ctx);
  return { ok: true, sections: await sectionsList(ctx, true) };
}

/** stock.saveSection: add a section or change one (name, kind, order, active). */
export async function saveSection(ctx: Ctx, p: { sectionId?: string; name?: string; kind?: string; displayOrder?: unknown; active?: boolean; posCode?: string; posName?: string }) {
  stockManager(ctx);
  const id0 = trim(p.sectionId);
  const ex = id0 ? (await ctx.db.query<{ id: string; name: string; kind: string; display_order: number; active: boolean }>(
    'select * from public.kiosk_stock_sections where id = $1 for update', [id0])).rows[0] : undefined;
  if (id0 && !ex) throw notFound('Section not found.');
  const name = p.name !== undefined ? trim(p.name).replace(/\s+/g, ' ') : ex?.name ?? '';
  if (name.length < 2 || name.length > 80) throw fail('Give the section a name (2 to 80 characters).');
  const kind = (trim(p.kind).toUpperCase() || ex?.kind || 'OTHER');
  if (!(ex?.kind === 'SERVICE' ? ['SERVICE'] : ['SPARE_PARTS', 'PROTECTION', 'OTHER']).includes(kind)) throw fail('Choose what the section holds: spare parts, protection, or other.');
  if (ex && ['SPARE_PARTS', 'PROTECTION'].includes(ex.id) && kind !== ex.kind) throw fail('The built-in sections keep their kind.');
  const order = p.displayOrder !== undefined && p.displayOrder !== '' ? qtyOf(p.displayOrder, 'order', 0) : ex?.display_order ?? 10;
  const active = p.active === undefined ? ex?.active ?? true : !!p.active;
  const exPos = ex as unknown as { pos_code?: string | null; pos_name?: string | null } | undefined;
  const posCode = p.posCode !== undefined ? trim(p.posCode).replace(/\s+/g, '') || null : exPos?.pos_code ?? null;
  if (posCode && !/^\d{8,14}$/.test(posCode)) throw fail('The Carrefour barcode is 8 to 14 digits.');
  const posName = p.posName !== undefined ? trim(p.posName).slice(0, 80) || null : exPos?.pos_name ?? null;
  const id = ex ? ex.id : await nextId(ctx.db, 'SEC');
  await ctx.db.query(`insert into public.kiosk_stock_sections (id, name, kind, display_order, active, pos_code, pos_name) values ($1,$2,$3,$4,$5,$6,$7)
    on conflict (id) do update set name = excluded.name, kind = excluded.kind, display_order = excluded.display_order, active = excluded.active,
      pos_code = excluded.pos_code, pos_name = excluded.pos_name`, [id, name, kind, order, active, posCode, posName]);
  await audit(ctx, ACTIONS.KIOSK_SECTION_SAVED, 'KIOSK_STOCK_SECTION', id, { newValue: { name, kind, active, posCode } });
  return { ok: true, sectionId: id, message: ex ? 'Section saved.' : 'Section added.' };
}

/** stock.items: every item, with its quantity in each store. */
export async function stockItems(ctx: Ctx, p: { section?: string }) {
  stockOverseer(ctx);
  const section = trim(p.section) || null;
  const rows = (await ctx.db.query<StockRow>(
    `select ${ITEM_COLS}, (select coalesce(sum(quantity),0)::int from public.kiosk_stock_levels l where l.stock_item_id = s.id) as quantity, null as branch_name
       from public.kiosk_stock_items s ${ITEM_JOINS} where ($1::text is null or s.section = $1) order by sec.display_order, br.name nulls first, s.name`, [section])).rows;
  const levels = (await ctx.db.query<{ stock_item_id: string; branch_id: string; quantity: number }>(
    'select stock_item_id, branch_id, quantity from public.kiosk_stock_levels where quantity <> 0')).rows;
  const by = new Map<string, Record<string, number>>();
  for (const l of levels) { const m = by.get(l.stock_item_id) ?? {}; m[l.branch_id] = l.quantity; by.set(l.stock_item_id, m); }
  const brands = (await ctx.db.query<{ id: string; name: string }>('select id, name from public.brands where active order by display_order, name')).rows;
  return {
    ok: true, currency: CURRENCY, sections: await sectionsList(ctx, true), brands: brands.map((b) => ({ brandId: b.id, name: b.name })),
    collections: COLLECTIONS.map((c) => ({ code: c, label: COLLECTION_LABEL[c] })),
    items: rows.map((r) => ({ ...stockView(r), levels: by.get(r.id) ?? {} })),
  };
}

interface SaveStock { stockItemId?: string; section?: string; name?: string; sku?: string; category?: string; brandId?: string; brand?: string; collection?: string;
  model?: string; unitCost?: unknown; sellPrice?: unknown; replacementPrice?: unknown; lowStockLevel?: unknown; active?: boolean; opening?: { branchId?: string; quantity?: unknown }[] }

async function brandIdOf(ctx: Ctx, p: { brandId?: string; brand?: string }): Promise<string | null | undefined> {
  if (p.brandId !== undefined && trim(p.brandId) === '' && p.brand === undefined) return null;
  if (trim(p.brandId)) {
    const b = (await ctx.db.query<{ id: string }>('select id from public.brands where id = $1', [trim(p.brandId)])).rows[0];
    if (!b) throw fail('Choose the brand from the list.');
    return b.id;
  }
  if (p.brand !== undefined) {
    if (!trim(p.brand)) return null;
    const b = (await ctx.db.query<{ id: string }>('select id from public.brands where lower(btrim(name)) = lower(btrim($1))', [trim(p.brand)])).rows[0];
    if (!b) throw fail(`The brand "${trim(p.brand)}" is not in the catalogue.`);
    return b.id;
  }
  return undefined;
}
function collectionOf(v: unknown): string | null | undefined {
  if (v === undefined) return undefined;
  const t = trim(String(v ?? '')).toUpperCase();
  if (!t) return null;
  const hit = COLLECTIONS.find((c) => c === t || COLLECTION_LABEL[c].toUpperCase() === t || COLLECTION_LABEL[c].toUpperCase().startsWith(t));
  if (!hit) throw fail(`The collection "${trim(String(v))}" is not one of: ${COLLECTIONS.map((c) => COLLECTION_LABEL[c]).join(', ')}.`);
  return hit;
}

/**
 * stock.saveItem / admin.saveKioskStockItem: add an item to the stock catalogue or change one. A new item can arrive with its
 * opening quantity in one or more stores (recorded as a purchase, "Opening stock").
 */
export async function saveStockItem(ctx: Ctx, p: SaveStock) {
  stockManager(ctx);
  let ex: StockRow | undefined;
  if (trim(p.stockItemId)) {
    ex = (await ctx.db.query<StockRow>('select * from public.kiosk_stock_items where id = $1 for update', [trim(p.stockItemId)])).rows[0];
    if (!ex) throw notFound('Item not found.');
  }
  const section = ex ? ex.section : trim(p.section);
  const sec = (await ctx.db.query<{ id: string; kind: string }>('select id, kind from public.kiosk_stock_sections where id = $1', [section])).rows[0];
  if (!sec) throw fail('Choose the section.');
  const name = p.name !== undefined ? trim(p.name).replace(/\s+/g, ' ') : ex?.name ?? '';
  if (name.length < 2 || name.length > 120) throw fail('Give the item a name (2 to 120 characters).');
  const costC = p.unitCost !== undefined ? moneyOrNull(p.unitCost, 'cost') : (ex?.unit_cost != null ? toCentsOrNull(ex.unit_cost) : null);
  let sell = ex ? (toCentsOrNull(ex.sell_price) ?? 0) : 0;
  if (p.sellPrice !== undefined && p.sellPrice !== '' && p.sellPrice !== null) sell = moneyOrNull(p.sellPrice, 'selling price') ?? 0;
  const low = sec.kind === 'SERVICE' ? 0 : p.lowStockLevel !== undefined && p.lowStockLevel !== '' ? qtyOf(p.lowStockLevel, 'low-stock level', 0) : ex?.low_stock_level ?? 0;
  const sku = p.sku !== undefined ? trim(p.sku) || null : ex?.sku ?? null;
  if (sku) {
    const dup = (await ctx.db.query<{ id: string }>('select id from public.kiosk_stock_items where lower(sku) = lower($1) and id <> $2', [sku, ex?.id ?? ''])).rows[0];
    if (dup) throw fail(`The barcode / SKU "${sku}" is already used by another item.`);
  }
  const b = await brandIdOf(ctx, p);
  const brandId = b === undefined ? ex?.brand_id ?? null : b;
  const c = collectionOf(p.collection);
  const collection = c === undefined ? ex?.collection ?? null : c;
  const model = p.model !== undefined ? trim(p.model).slice(0, 120) || null : ex?.model ?? null;
  const category = p.category !== undefined ? trim(p.category) || null : ex?.category ?? null;
  const active = p.active !== undefined ? truthy(p.active) : ex?.active ?? true;
  // The replacement price of a protection product's plan (owner's price list 2026-12-26); empty = no plan, no warranty.
  const repC = p.replacementPrice !== undefined ? (p.replacementPrice === '' || p.replacementPrice === null ? null : moneyOrNull(p.replacementPrice, 'replacement price'))
    : ex ? toCentsOrNull(ex.replacement_price ?? null) : sec.kind === 'PROTECTION' ? PROTECTION_PLAN.replacementPriceCents : null;
  let id: string;
  if (ex) {
    id = ex.id;
    await ctx.db.query(`update public.kiosk_stock_items set name=$2, sku=$3, category=$4, unit_cost=$5, low_stock_level=$6, active=$7, updated_at=now(),
      updated_by=$8, sell_price=$9, brand_id=$10, collection=$11, model=$12, replacement_price=$13 where id=$1`,
      [id, name, sku, category, costC === null ? null : centsToDecimal(costC), low, active, ctx.p.name, centsToDecimal(sell), brandId, collection, model, repC === null ? null : centsToDecimal(repC)]);
  } else {
    id = await nextId(ctx.db, 'KST');
    await ctx.db.query(`insert into public.kiosk_stock_items (id, section, name, sku, category, unit_cost, low_stock_level, active, updated_by, sell_price, brand_id, collection, model, replacement_price)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [id, section, name, sku, category, costC === null ? null : centsToDecimal(costC), low, active, ctx.p.name, centsToDecimal(sell), brandId, collection, model, repC === null ? null : centsToDecimal(repC)]);
  }
  await audit(ctx, ACTIONS.KIOSK_STOCK_ITEM_SAVED, 'KIOSK_STOCK_ITEM', id, { newValue: { section, name, sku, active } });
  let opened = 0;
  for (const o of p.opening ?? []) {
    if (o.quantity === undefined || o.quantity === '' || Number(o.quantity) === 0) continue;
    const st = await storeOf(ctx, o.branchId);
    const q = qtyOf(o.quantity);
    await purchaseInto(ctx, st, null, null, 'Opening stock', [{ id, name, qty: q, costC }]);
    opened += q;
  }
  return { ok: true, stockItemId: id, message: (ex ? 'Saved.' : 'Item added.') + (opened ? ` ${opened} in stock.` : '') };
}

/** stock.bulkItems: many items at once (a pasted sheet). An item whose barcode / SKU already exists gets the quantity added. */
export async function bulkStockItems(ctx: Ctx, p: { section?: string; branchId?: string; rows?: SaveStock[] & { quantity?: unknown }[] }) {
  stockManager(ctx);
  const rows = (p.rows ?? []) as (SaveStock & { quantity?: unknown })[];
  if (!rows.length) throw fail('Paste at least one line.');
  if (rows.length > 500) throw fail('Five hundred lines at most at a time.');
  const st = trim(p.branchId) ? await storeOf(ctx, p.branchId) : null;
  let added = 0, updated = 0, units = 0;
  for (const [i, r] of rows.entries()) {
    try {
      const sku = trim(r.sku);
      const ex = sku ? (await ctx.db.query<{ id: string }>('select id from public.kiosk_stock_items where lower(sku) = lower($1)', [sku])).rows[0] : undefined;
      const q = r.quantity === undefined || r.quantity === '' ? 0 : qtyOf(r.quantity, 'quantity', 0);
      if (q && !st) throw fail('Choose the store the quantities go into.');
      const res = await saveStockItem(ctx, { ...r, sku: ex ? undefined : r.sku, stockItemId: ex?.id, section: ex ? undefined : trim(r.section) || trim(p.section),
        opening: q && st ? [{ branchId: st.branchId, quantity: q }] : [] });
      if (ex) updated++; else added++;
      units += q;
      void res;
    } catch (e) {
      throw fail(`Line ${i + 1}: ${(e as Error).message}`);
    }
  }
  return { ok: true, added, updated, units, message: `${added} item${added === 1 ? '' : 's'} added, ${updated} updated${units ? `, ${units} in stock` : ''}.` };
}

async function purchaseInto(ctx: Ctx, st: { branchId: string; vendorId: string; name: string }, supplier: string | null, reference: string | null, note: string,
  lines: { id: string; name: string; qty: number; costC: number | null; serials?: string[] }[], poId: string | null = null) {
  const pid = await nextId(ctx.db, 'KPU');
  const total = lines.reduce((a, l) => a + (l.costC ?? 0) * l.qty, 0);
  await ctx.db.query(`insert into public.kiosk_purchases (id, branch_id, supplier, reference, note, total_cost, lines, created_by, po_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [pid, st.branchId, supplier, reference, note || null, centsToDecimal(total),
      JSON.stringify(lines.map((l) => ({ stockItemId: l.id, name: l.name, quantity: l.qty, unitCost: l.costC === null ? null : centsToNumber(l.costC),
        ...(l.serials?.length ? { serials: l.serials } : {}) }))), ctx.p.name, poId]);
  for (const l of lines) {
    const sn = l.serials?.length ? `S/N ${l.serials.slice(0, 10).join(', ')}${l.serials.length > 10 ? ` +${l.serials.length - 10} more` : ''}` : '';
    await moveStock(ctx, st.branchId, l.id, l.qty, 'PURCHASE', { refId: pid, note: [poId, supplier, reference, note, sn].filter(Boolean).join(' · ') || undefined });
  }
  await audit(ctx, ACTIONS.KIOSK_PURCHASE, 'KIOSK_PURCHASE', pid, { newValue: centsToNumber(total), vendorId: st.vendorId, branchId: st.branchId,
    details: { supplier: supplier ?? undefined, lines: lines.map((l) => `${l.qty} x ${l.name}`) } });
  return pid;
}

/** Serial numbers typed or scanned into one box: separated by spaces, commas, semicolons or new lines. */
export const serialsOf = (v: unknown): string[] => trim(String(v ?? '')).split(/[\s,;]+/).filter(Boolean);

/**
 * stock.purchase: the goods receipt (GRPO, owner request 2026-12-28) — stock bought into one store. A cost given updates the
 * item's unit cost. Serial numbers are optional; where given, the quantity is their number. They are kept on the receipt.
 */
export async function stockPurchase(ctx: Ctx, p: { branchId?: string; supplier?: string; reference?: string; note?: string; section?: string; brandId?: string;
  lines?: { stockItemId?: string; sku?: string; name?: string; serials?: string; quantity?: unknown; unitCost?: unknown; sellPrice?: unknown }[] }) {
  stockManager(ctx);
  const st = await storeOf(ctx, p.branchId);
  // Each line: barcode, name, quantity, cost (optional), selling price (owner request 2026-12-20). A barcode that is not in the
  // stock catalogue is a new product: it is added (in the chosen section, no stock yet) when the order is saved.
  const want = (p.lines ?? []).filter((l) => trim(l.stockItemId) || trim(l.sku) || trim(l.name));
  if (!want.length) throw fail('Add at least one item.');
  const lines: { id: string; name: string; qty: number; costC: number | null; sellC: number | null; serials: string[] }[] = [];
  const seen = new Set<string>();
  for (const [n, l] of want.entries()) {
    const at = `Line ${n + 1}: `;
    let it = trim(l.stockItemId) ? (await ctx.db.query<{ id: string; name: string; unit_cost: string | null }>('select id, name, unit_cost from public.kiosk_stock_items where id = $1', [trim(l.stockItemId)])).rows[0] : undefined;
    if (!it && trim(l.sku)) it = (await ctx.db.query<{ id: string; name: string; unit_cost: string | null }>('select id, name, unit_cost from public.kiosk_stock_items where lower(sku) = lower($1)', [trim(l.sku)])).rows[0];
    const serials = serialsOf(l.serials);
    if (serials.some((s) => s.length > 60)) throw fail(at + 'a serial number is at most 60 characters.');
    const qty = serials.length || (() => { try { return qtyOf(l.quantity); } catch (e) { throw fail(at + (e as Error).message); } })();
    const costC = (() => { try { return moneyOrNull(l.unitCost, 'cost'); } catch (e) { throw fail(at + (e as Error).message); } })();
    const sellC = (() => { try { return moneyOrNull(l.sellPrice, 'selling price'); } catch (e) { throw fail(at + (e as Error).message); } })();
    if (!it) {
      const name = trim(l.name).replace(/\s+/g, ' ');
      if (name.length < 2) throw fail(at + 'a new barcode needs the product name.');
      const made = await saveStockItem(ctx, { section: trim(p.section) || 'SPARE_PARTS', name, sku: trim(l.sku) || undefined, brandId: trim(p.brandId) || undefined,
        sellPrice: sellC === null ? 0 : centsToNumber(sellC), unitCost: costC === null ? '' : centsToNumber(costC) });
      it = { id: String(made.stockItemId), name, unit_cost: costC === null ? null : centsToDecimal(costC) };
    }
    for (const s of serials) {
      const k = `${it.id}|${s.toLowerCase()}`;
      if (seen.has(k)) throw fail(`${at}the serial number ${s} is on this receipt twice.`);
      seen.add(k);
    }
    // The same part on several rows is one line (kept apart where the cost differs, or only some pieces have a serial number).
    const cost = costC ?? toCentsOrNull(it.unit_cost);
    const same = lines.find((x) => x.id === it!.id && x.costC === cost && (x.serials.length > 0) === (serials.length > 0));
    if (same) { same.qty += qty; same.serials.push(...serials); if (sellC !== null) same.sellC = sellC; }
    else lines.push({ id: it.id, name: it.name, qty, costC: cost, sellC, serials });
  }
  // A piece is received once: the same serial number of the same part on an earlier receipt is a mistake.
  for (const l of lines.filter((x) => x.serials.length)) {
    const dup = (await ctx.db.query<{ id: string; serial: string }>(
      `select p.id, s.serial from public.kiosk_purchases p, jsonb_array_elements(p.lines) x, jsonb_array_elements_text(x -> 'serials') s(serial)
        where jsonb_typeof(x -> 'serials') = 'array' and x ->> 'stockItemId' = $1 and lower(s.serial) = any($2::text[]) limit 1`,
      [l.id, l.serials.map((s) => s.toLowerCase())])).rows[0];
    if (dup) throw fail(`${l.name}: the serial number ${dup.serial} was already received (${dup.id}).`);
  }
  for (const l of lines) if (l.costC !== null) await ctx.db.query('update public.kiosk_stock_items set unit_cost = $2, updated_at = now() where id = $1', [l.id, centsToDecimal(l.costC)]);
  for (const l of lines) if (l.sellC !== null) await ctx.db.query('update public.kiosk_stock_items set sell_price = $2, updated_at = now() where id = $1', [l.id, centsToDecimal(l.sellC)]);
  const pid = await purchaseInto(ctx, st, trim(p.supplier) || null, trim(p.reference) || null, trim(p.note), lines);
  return { ok: true, purchaseId: pid, message: `Goods receipt ${pid}: ${lines.reduce((a, l) => a + l.qty, 0)} item(s) into ${st.name}.` };
}

/** stock.transfer: stock moved from one store to another. */
export async function stockTransfer(ctx: Ctx, p: { fromBranchId?: string; toBranchId?: string; note?: string; lines?: { stockItemId?: string; quantity?: unknown }[] }) {
  const from = await storeOf(ctx, p.fromBranchId);
  const to = await storeOf(ctx, p.toBranchId);
  if (from.branchId === to.branchId) throw fail('Choose two different stores.');
  const want = (p.lines ?? []).filter((l) => trim(l.stockItemId));
  if (!want.length) throw fail('Add at least one item.');
  const items = (await ctx.db.query<{ id: string; name: string }>('select id, name from public.kiosk_stock_items where id = any($1::text[])', [want.map((l) => trim(l.stockItemId))])).rows;
  const lines = want.map((l) => { const it = items.find((x) => x.id === trim(l.stockItemId)); if (!it) throw notFound('Item not found.'); return { id: it.id, name: it.name, qty: qtyOf(l.quantity) }; });
  const tid = await nextId(ctx.db, 'KTR');
  const note = trim(p.note);
  await ctx.db.query(`insert into public.kiosk_transfers (id, from_branch_id, to_branch_id, note, lines, created_by) values ($1,$2,$3,$4,$5,$6)`,
    [tid, from.branchId, to.branchId, note || null, JSON.stringify(lines.map((l) => ({ stockItemId: l.id, name: l.name, quantity: l.qty }))), ctx.p.name]);
  for (const l of lines) {
    await moveStock(ctx, from.branchId, l.id, -l.qty, 'TRANSFER_OUT', { refId: tid, refuseShort: true, label: l.name, note: `To ${to.name}` + (note ? ` · ${note}` : '') });
    await moveStock(ctx, to.branchId, l.id, l.qty, 'TRANSFER_IN', { refId: tid, note: `From ${from.name}` + (note ? ` · ${note}` : '') });
  }
  await audit(ctx, ACTIONS.KIOSK_TRANSFER, 'KIOSK_TRANSFER', tid, { newValue: lines.length, branchId: from.branchId,
    details: { from: from.branchId, to: to.branchId, lines: lines.map((l) => `${l.qty} x ${l.name}`) } });
  return { ok: true, transferId: tid, message: `Transfer ${tid}: ${lines.reduce((a, l) => a + l.qty, 0)} item(s) from ${from.name} to ${to.name}.` };
}

/** stock.moves: the movements of one store, or of every store. */
export async function stockMoves(ctx: Ctx, p: { branchId?: string; stockItemId?: string }) {
  stockOverseer(ctx);
  return movesOf(ctx, trim(p.branchId) || null, trim(p.stockItemId) || null);
}

/** stock.store: one store's sections and items (for the count, the purchase and the transfer screens). */
export async function stockStore(ctx: Ctx, p: { branchId?: string; section?: string }) {
  const st = await storeOf(ctx, p.branchId);
  const sections = (await sectionsList(ctx)).filter((x) => x.kind !== 'SERVICE');
  const section = trim(p.section) || sections[0]?.sectionId || 'SPARE_PARTS';
  if (section === 'RECEIVED_DEVICES') {
    const rows = (await ctx.db.query<Parameters<typeof receivedView>[0]>(RECEIVED_SQL, [st.branchId])).rows;
    return { ok: true, store: st, section, sections, currency: CURRENCY, devices: rows.map(receivedView) };
  }
  return { ok: true, store: st, section, sections, currency: CURRENCY, items: (await storeItems(ctx, st.branchId, section)).map(stockView) };
}

/**
 * stock.count: a barcode stock count of one store's section (owner requests 2026-12-18/19). Items not scanned count as 0;
 * the stock manager applies the differences, each one a movement "Stock count".
 */
export async function stockCount(ctx: Ctx, p: { branchId?: string; section?: string; counts?: { stockItemId?: string; counted?: unknown }[]; note?: string; apply?: boolean }) {
  const st = await storeOf(ctx, p.branchId);
  const section = trim(p.section) || 'SPARE_PARTS';
  const sec = (await ctx.db.query<{ name: string }>('select name from public.kiosk_stock_sections where id = $1', [section])).rows[0];
  if (!sec) throw invalid('Choose a section of the store.');
  const counts = new Map<string, number>();
  for (const c of p.counts ?? []) counts.set(trim(c.stockItemId), qtyOf(c.counted, 'count', 0));
  const rows = await storeItems(ctx, st.branchId, section);
  for (const id of counts.keys()) if (!rows.some((r) => r.id === id)) throw notFound('Item not found.');
  const lines = rows.map((r) => {
    const expected = Number(r.quantity ?? 0); const counted = counts.get(r.id) ?? 0;
    return { stockItemId: r.id, name: r.name, sku: r.sku ?? '', expected, counted, difference: counted - expected };
  });
  const diffs = lines.filter((l) => l.difference !== 0);
  if (!p.apply) return { ok: true, section, sectionLabel: sec.name, lines, differences: diffs.length, applied: false };
  const note = ('Stock count' + (trim(p.note) ? ': ' + trim(p.note) : '')).slice(0, 500);
  for (const d of diffs) {
    const after = await moveStock(ctx, st.branchId, d.stockItemId, d.difference, 'COUNT', { note });
    await audit(ctx, ACTIONS.KIOSK_STOCK_MOVED, 'KIOSK_STOCK_ITEM', d.stockItemId, {
      newValue: after, vendorId: st.vendorId, branchId: st.branchId, details: { change: d.difference, reason: 'COUNT', note, count: d.counted },
    });
  }
  return { ok: true, section, sectionLabel: sec.name, lines, differences: diffs.length, applied: true,
    message: diffs.length ? `Stock count applied: ${diffs.length} item${diffs.length === 1 ? '' : 's'} corrected.` : 'Stock count matches the store. Nothing to correct.' };
}

/* ---------- handover of received devices to Qatar Mobile (owner requests 2026-12-18/19) ----------
   The stock manager hands a store's received devices to Qatar Mobile's storekeeper: one confirmation creates the
   collection note and marks every device on it collected, and the handover receipt prints for the storekeeper to sign. */
const HANDOVER_ELIGIBLE = `t.branch_id = $1 and t.voucher_id is not null and t.collected_at is null and t.status = 'READY_FOR_COLLECTION'
  and not exists (select 1 from public.collection_items i join public.collections c on c.id = i.batch_id
                   where i.trade_in_id = t.id and i.item_status = 'PENDING' and c.status in ('DRAFT','READY_FOR_COLLECTION','PARTIALLY_COLLECTED','COLLECTION_EXCEPTION'))`;

/** stock.handovers: one store's devices ready to hand over, and its past handovers. */
export async function stockHandovers(ctx: Ctx, p: { branchId?: string }) {
  stockManager(ctx);
  const st = await storeOf(ctx, p.branchId);
  const ready = (await ctx.db.query<{ id: string; brand_snapshot: string | null; model_snapshot: string | null; storage_snapshot: string | null; imei: string | null;
    final_customer_value: string | null; device_received_at: Date | null }>(
    `select t.id, t.brand_snapshot, t.model_snapshot, t.storage_snapshot, t.imei, t.final_customer_value, t.device_received_at
       from public.trade_ins t where ${HANDOVER_ELIGIBLE} order by t.device_received_at nulls last, t.id`, [st.branchId])).rows;
  const past = (await ctx.db.query<{ id: string; device_count: number; collected_device_count: number; customer_value_total: string; collected_at: Date | null; created_at: Date; notes: string | null }>(
    `select id, device_count, collected_device_count, customer_value_total, collected_at, created_at, notes from public.collections
      where branch_id = $1 order by created_at desc limit 50`, [st.branchId])).rows;
  return {
    ok: true, currency: CURRENCY, store: st,
    devices: ready.map((r) => ({ tradeInId: r.id, device: [r.brand_snapshot, r.model_snapshot, r.storage_snapshot].filter(Boolean).join(' '), imei: r.imei ?? '',
      value: centsToNumber(toCentsOrNull(r.final_customer_value) ?? 0), receivedAt: fmtDateTime(r.device_received_at) })),
    handovers: past.map((b) => ({ handoverId: b.id, devices: b.collected_device_count || b.device_count, value: centsToNumber(toCentsOrNull(b.customer_value_total) ?? 0),
      at: fmtDateTime(b.collected_at ?? b.created_at), storekeeper: storekeeperOf(b.notes) })),
  };
}

function storekeeperOf(notes: string | null): string {
  const m = /Qatar Mobile storekeeper: ([^\n·]+)/.exec(notes ?? '');
  return m ? m[1].trim() : '';
}

/** stock.handover: confirm the transfer of the chosen devices to Qatar Mobile's storekeeper. */
export async function stockHandover(ctx: Ctx, p: { branchId?: string; tradeInIds?: string[]; storekeeper?: string; note?: string }) {
  stockManager(ctx);
  const st = await storeOf(ctx, p.branchId);
  const storekeeper = trim(p.storekeeper);
  if (storekeeper.length < 2) throw fail('Enter the name of Qatar Mobile\u2019s storekeeper who receives the devices.');
  const ids = (p.tradeInIds ?? []).map((x) => trim(x)).filter(Boolean);
  if (!ids.length) throw fail('Choose the devices to hand over.');
  const ok = (await ctx.db.query<{ id: string }>(`select t.id from public.trade_ins t where ${HANDOVER_ELIGIBLE} and t.id = any($2::text[])`, [st.branchId, ids])).rows;
  if (ok.length !== new Set(ids).size) throw fail('Some of those devices are not in this store or are already handed over. Refresh and try again.');
  const note = `Handed over by ${ctx.p.name} · Qatar Mobile storekeeper: ${storekeeper}` + (trim(p.note) ? ` · ${trim(p.note)}` : '');
  const made = await createBatch(ctx, { vendorId: st.vendorId, branchId: st.branchId, tradeInIds: ids, notes: note });
  await markCollected(ctx, made.batchId, { items: [] });
  await ctx.db.query(`update public.trade_ins set collected_by = $2 where collection_batch_id = $1 and collected_at is not null`,
    [made.batchId, `${storekeeper} (Qatar Mobile storekeeper) · handed over by ${ctx.p.name} (${ctx.p.principalId})`]);
  const doc = await stockHandoverDoc(ctx, { handoverId: made.batchId });
  return { ...doc, message: `${made.deviceCount} device${made.deviceCount === 1 ? '' : 's'} handed over to Qatar Mobile. Print the receipt for the storekeeper to sign.` };
}

/** stock.handoverDoc: the handover receipt (reprint). */
export async function stockHandoverDoc(ctx: Ctx, p: { handoverId?: string }) {
  stockManager(ctx);
  const b = (await ctx.db.query<{ id: string; branch_id: string | null; notes: string | null; collected_at: Date | null; created_at: Date; customer_value_total: string;
    vendor_name: string; branch_name: string | null; store_name: string | null }>(
    `select c.id, c.branch_id, c.notes, c.collected_at, c.created_at, c.customer_value_total, v.name as vendor_name, br.name as branch_name, s.name as store_name
       from public.collections c join public.vendors v on v.id = c.vendor_id left join public.branches br on br.id = c.branch_id
       left join public.kiosk_stores s on s.branch_id = c.branch_id where c.id = $1`, [trim(p.handoverId)])).rows[0];
  if (!b) throw notFound('Handover not found.');
  const lines = (await ctx.db.query<{ trade_in_id: string; device_snapshot: string | null; imei: string | null; grade_code: string | null; customer_value: string; item_status: string }>(
    `select trade_in_id, device_snapshot, imei, grade_code, customer_value, item_status from public.collection_items where batch_id = $1 order by trade_in_id`, [b.id])).rows;
  const by = /Handed over (?:at the kiosk )?by ([^·]+)/.exec(b.notes ?? '');
  return {
    ok: true, handover: {
      handoverId: b.id, at: fmtDateTime(b.collected_at ?? b.created_at), vendorName: b.vendor_name, branchName: b.branch_name ?? '', storeName: b.store_name ?? '',
      handedOverBy: by ? by[1].trim() : '', storekeeper: storekeeperOf(b.notes), currency: CURRENCY,
      total: centsToNumber(toCentsOrNull(b.customer_value_total) ?? 0),
      lines: lines.map((l) => ({ tradeInId: l.trade_in_id, device: l.device_snapshot ?? '', imei: l.imei ?? '', grade: l.grade_code ?? '',
        value: centsToNumber(toCentsOrNull(l.customer_value) ?? 0), status: l.item_status })),
    },
  };
}

/** stock.dashboard: every store at a glance. */
export async function stockDashboard(ctx: Ctx) {
  stockOverseer(ctx);
  const stores = (await ctx.db.query<{ branch_id: string; name: string; active: boolean; vendor_name: string; items: number; units: number; cost: string; sell: string; low: number }>(
    `select s.branch_id, s.name, s.active, v.name as vendor_name,
            count(l.*) filter (where l.quantity > 0)::int as items, coalesce(sum(l.quantity) filter (where l.quantity > 0), 0)::int as units,
            coalesce(sum(l.quantity * coalesce(i.unit_cost, 0)) filter (where l.quantity > 0), 0)::text as cost,
            coalesce(sum(l.quantity * i.sell_price) filter (where l.quantity > 0), 0)::text as sell,
            count(*) filter (where i.active and coalesce(l.quantity, 0) <= i.low_stock_level and i.low_stock_level > 0)::int as low
       from public.kiosk_stores s join public.branches b on b.id = s.branch_id join public.vendors v on v.id = b.vendor_id
       left join public.kiosk_stock_levels l on l.branch_id = s.branch_id left join public.kiosk_stock_items i on i.id = l.stock_item_id
      group by s.branch_id, s.name, s.active, v.name order by v.name, s.name`)).rows;
  const dev = (await ctx.db.query<{ branch_id: string; n: number; ready: number }>(
    `select t.branch_id, count(*)::int as n, count(*) filter (where t.voucher_id is not null and t.status = 'READY_FOR_COLLECTION')::int as ready
       from public.trade_ins t where t.device_received and t.collected_at is null and t.branch_id in (select branch_id from public.kiosk_stores) group by t.branch_id`)).rows;
  const sales = (await ctx.db.query<{ branch_id: string; service: string; n: number; total: string; waiting: number }>(
    `select branch_id, service, count(*) filter (where status in ('COMPLETED','DELIVERED') and coalesce(paid_at, created_at) > now() - interval '30 days')::int as n,
            coalesce(sum(total) filter (where status in ('COMPLETED','DELIVERED') and coalesce(paid_at, created_at) > now() - interval '30 days'), 0)::text as total,
            count(*) filter (where status in ('AWAITING_PAYMENT','READY'))::int as waiting
       from public.kiosk_orders group by branch_id, service`)).rows;
  const lowItems = (await ctx.db.query<{ name: string; store: string; quantity: number; low_stock_level: number }>(
    `select i.name, s.name as store, coalesce(l.quantity, 0) as quantity, i.low_stock_level from public.kiosk_stores s
       cross join public.kiosk_stock_items i left join public.kiosk_stock_levels l on l.branch_id = s.branch_id and l.stock_item_id = i.id
      where s.active and i.active and i.low_stock_level > 0 and coalesce(l.quantity, 0) <= i.low_stock_level and (i.branch_id is null or i.branch_id = s.branch_id)
      order by coalesce(l.quantity, 0), i.name limit 30`)).rows;
  const num = (v: string) => centsToNumber(toCentsOrNull(v) ?? 0);
  const view = stores.map((s) => {
    const d = dev.find((x) => x.branch_id === s.branch_id);
    const sv = (svc: string) => sales.find((x) => x.branch_id === s.branch_id && x.service === svc);
    return {
      branchId: s.branch_id, name: s.name, vendor: s.vendor_name, active: s.active, items: s.items, units: s.units, costValue: num(s.cost), sellValue: num(s.sell), low: s.low,
      devices: d?.n ?? 0, readyToHandOver: d?.ready ?? 0,
      protection: { sold: sv('SCREEN_PROTECTION')?.n ?? 0, total: num(sv('SCREEN_PROTECTION')?.total ?? '0'), waiting: sv('SCREEN_PROTECTION')?.waiting ?? 0 },
      repair: { delivered: sv('REPAIR')?.n ?? 0, total: num(sv('REPAIR')?.total ?? '0'), waiting: sv('REPAIR')?.waiting ?? 0 },
    };
  });
  const sum = (f: (x: (typeof view)[number]) => number) => view.reduce((a, x) => a + f(x), 0);
  return {
    ok: true, currency: CURRENCY, stores: view,
    totals: { stores: view.length, units: sum((x) => x.units), costValue: sum((x) => x.costValue), sellValue: sum((x) => x.sellValue), low: sum((x) => x.low),
      devices: sum((x) => x.devices), readyToHandOver: sum((x) => x.readyToHandOver), sales30: sum((x) => x.protection.total + x.repair.total) },
    lowItems: lowItems.map((l) => ({ name: l.name, store: l.store, quantity: l.quantity, lowStockLevel: l.low_stock_level })),
    moves: (await movesOf(ctx, null, null)).moves.slice(0, 15),
    purchaseOrders: (await ctx.db.query<PoRow>(`${PO_SELECT} where o.status in ('DRAFT','SENT','PARTIAL') order by o.expected_date nulls last, o.created_at limit 20`)).rows.map((r) => poView(r)),
  };
}

/* ---------- purchase orders (owner request 2026-12-20) ----------
   DRAFT (editable) → SENT (printed for the supplier) → PARTIAL → RECEIVED; what will not come is closed with a reason
   (CLOSED, or CANCELLED when nothing was received). Only received quantities enter the store, each receipt a purchase. */
const PO_STATUS: Record<string, string> = { DRAFT: 'Draft', SENT: 'Sent to the supplier', PARTIAL: 'Partly received', RECEIVED: 'Received', CLOSED: 'Closed', CANCELLED: 'Cancelled' };
interface PoRow { id: string; supplier: string; supplier_contact: string | null; branch_id: string; status: string; expected_date: string | null; note: string | null;
  total_cost: string; created_by: string | null; created_at: Date; sent_at: Date | null; sent_by: string | null; closed_at: Date | null; close_reason: string | null;
  store_name?: string; vendor_name?: string; ordered?: number; received?: number }
interface PoLine { line_no: number; stock_item_id: string; name: string; quantity: number; received: number; unit_cost: string | null; sell_price?: string | null; sku?: string | null }

function poView(r: PoRow, lines?: PoLine[]) {
  const ed = r.expected_date as unknown;
  const due = !ed ? '' : ed instanceof Date
    ? `${ed.getFullYear()}-${String(ed.getMonth() + 1).padStart(2, '0')}-${String(ed.getDate()).padStart(2, '0')}` : String(ed).slice(0, 10);
  const open = ['SENT', 'PARTIAL'].includes(r.status);
  return {
    poId: r.id, supplier: r.supplier, supplierContact: r.supplier_contact ?? '', branchId: r.branch_id, store: r.store_name ?? '', vendor: r.vendor_name ?? '',
    status: r.status, statusLabel: PO_STATUS[r.status] ?? r.status, expectedDate: due, overdue: open && !!due && due < new Date().toISOString().slice(0, 10),
    note: r.note ?? '', total: centsToNumber(toCentsOrNull(r.total_cost) ?? 0), currency: CURRENCY, createdBy: r.created_by ?? '', createdAt: fmtDateTime(r.created_at),
    sentAt: fmtDateTime(r.sent_at), sentBy: r.sent_by ?? '', closedAt: fmtDateTime(r.closed_at), closeReason: r.close_reason ?? '',
    ordered: Number(r.ordered ?? 0), received: Number(r.received ?? 0),
    ...(lines ? { lines: lines.map((l) => ({ lineNo: l.line_no, stockItemId: l.stock_item_id, name: l.name, sku: l.sku ?? '', quantity: l.quantity, received: l.received,
      outstanding: l.quantity - l.received, unitCost: l.unit_cost === null ? null : centsToNumber(toCentsOrNull(l.unit_cost) ?? 0),
      sellPrice: l.sell_price == null ? null : centsToNumber(toCentsOrNull(l.sell_price) ?? 0),
      lineTotal: centsToNumber((toCentsOrNull(l.unit_cost) ?? 0) * l.quantity) })) } : {}),
  };
}
const PO_SELECT = `select o.*, s.name as store_name, v.name as vendor_name,
    (select coalesce(sum(quantity),0)::int from public.kiosk_purchase_order_lines l where l.po_id = o.id) as ordered,
    (select coalesce(sum(received),0)::int from public.kiosk_purchase_order_lines l where l.po_id = o.id) as received
  from public.kiosk_purchase_orders o join public.branches b on b.id = o.branch_id join public.vendors v on v.id = b.vendor_id
  left join public.kiosk_stores s on s.branch_id = o.branch_id`;

async function loadPo(ctx: Ctx, poId: unknown, lock = false) {
  stockManager(ctx);
  const r = (await ctx.db.query<PoRow>(`${PO_SELECT} where o.id = $1${lock ? ' for update of o' : ''}`, [trim(String(poId ?? ''))])).rows[0];
  if (!r) throw notFound('Purchase order not found.');
  const lines = (await ctx.db.query<PoLine>(`select l.*, i.sku from public.kiosk_purchase_order_lines l join public.kiosk_stock_items i on i.id = l.stock_item_id
    where l.po_id = $1 order by l.line_no`, [r.id])).rows;
  return { r, lines };
}

/** stock.purchaseOrders: every purchase order, newest first (optionally one status, or "OPEN"). */
export async function stockPurchaseOrders(ctx: Ctx, p: { status?: string }) {
  stockManager(ctx);
  const st = trim(p.status).toUpperCase() || null;
  const rows = (await ctx.db.query<PoRow>(`${PO_SELECT} where ($1::text is null or o.status = $1 or ($1 = 'OPEN' and o.status in ('DRAFT','SENT','PARTIAL')))
    order by o.created_at desc limit 300`, [st])).rows;
  return { ok: true, currency: CURRENCY, orders: rows.map((r) => poView(r)) };
}

/** stock.purchaseOrder: one purchase order with its lines. */
export async function stockPurchaseOrder(ctx: Ctx, p: { poId?: string }) {
  const { r, lines } = await loadPo(ctx, p.poId);
  return { ok: true, order: poView(r, lines) };
}

/** stock.savePurchaseOrder: create a purchase order, or change a draft. */
export async function savePurchaseOrder(ctx: Ctx, p: { poId?: string; supplier?: string; supplierContact?: string; branchId?: string; expectedDate?: string; note?: string;
  section?: string; lines?: { stockItemId?: string; sku?: string; name?: string; quantity?: unknown; unitCost?: unknown; sellPrice?: unknown }[] }) {
  stockManager(ctx);
  let ex: PoRow | undefined;
  if (trim(p.poId)) {
    ex = (await loadPo(ctx, p.poId, true)).r;
    if (ex.status !== 'DRAFT') throw fail('Only a draft purchase order can be changed. This one is "' + (PO_STATUS[ex.status] ?? ex.status) + '".');
  }
  const supplier = trim(p.supplier).replace(/\s+/g, ' ') || ex?.supplier || '';
  if (supplier.length < 2) throw fail('Enter the supplier.');
  const st = await storeOf(ctx, p.branchId ?? ex?.branch_id);
  const due = trim(p.expectedDate) || null;
  if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) throw invalid('The expected date is a date.');
  // Each line: barcode, name, quantity, cost (optional), selling price (owner request 2026-12-20). A barcode that is not in the
  // stock catalogue is a new product: it is added (in the chosen section, no stock yet) when the order is saved.
  const want = (p.lines ?? []).filter((l) => trim(l.stockItemId) || trim(l.sku) || trim(l.name));
  if (!want.length) throw fail('Add at least one item.');
  const lines: { id: string; name: string; qty: number; costC: number | null; sellC: number | null }[] = [];
  for (const [n, l] of want.entries()) {
    const at = `Line ${n + 1}: `;
    let it = trim(l.stockItemId) ? (await ctx.db.query<{ id: string; name: string; unit_cost: string | null }>('select id, name, unit_cost from public.kiosk_stock_items where id = $1', [trim(l.stockItemId)])).rows[0] : undefined;
    if (!it && trim(l.sku)) it = (await ctx.db.query<{ id: string; name: string; unit_cost: string | null }>('select id, name, unit_cost from public.kiosk_stock_items where lower(sku) = lower($1)', [trim(l.sku)])).rows[0];
    const qty = (() => { try { return qtyOf(l.quantity); } catch (e) { throw fail(at + (e as Error).message); } })();
    const costC = (() => { try { return moneyOrNull(l.unitCost, 'cost'); } catch (e) { throw fail(at + (e as Error).message); } })();
    const sellC = (() => { try { return moneyOrNull(l.sellPrice, 'selling price'); } catch (e) { throw fail(at + (e as Error).message); } })();
    if (!it) {
      const name = trim(l.name).replace(/\s+/g, ' ');
      if (name.length < 2) throw fail(at + 'a new barcode needs the product name.');
      const made = await saveStockItem(ctx, { section: trim(p.section) || 'SPARE_PARTS', name, sku: trim(l.sku) || undefined,
        sellPrice: sellC === null ? 0 : centsToNumber(sellC), unitCost: costC === null ? '' : centsToNumber(costC) });
      it = { id: String(made.stockItemId), name, unit_cost: costC === null ? null : centsToDecimal(costC) };
    }
    lines.push({ id: it.id, name: it.name, qty, costC: costC ?? toCentsOrNull(it.unit_cost), sellC });
  }
  await refuseServices(ctx, lines.map((l) => l.id));
  const total = lines.reduce((a, l) => a + (l.costC ?? 0) * l.qty, 0);
  const id = ex ? ex.id : await nextId(ctx.db, 'PO');
  if (ex) {
    await ctx.db.query(`update public.kiosk_purchase_orders set supplier=$2, supplier_contact=$3, branch_id=$4, expected_date=$5, note=$6, total_cost=$7, updated_at=now() where id=$1`,
      [id, supplier, trim(p.supplierContact) || null, st.branchId, due, trim(p.note) || null, centsToDecimal(total)]);
    await ctx.db.query('delete from public.kiosk_purchase_order_lines where po_id = $1', [id]);
  } else {
    await ctx.db.query(`insert into public.kiosk_purchase_orders (id, supplier, supplier_contact, branch_id, expected_date, note, total_cost, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, supplier, trim(p.supplierContact) || null, st.branchId, due, trim(p.note) || null, centsToDecimal(total), ctx.p.name]);
  }
  for (const [i, l] of lines.entries()) {
    await ctx.db.query(`insert into public.kiosk_purchase_order_lines (po_id, line_no, stock_item_id, name, quantity, unit_cost, sell_price) values ($1,$2,$3,$4,$5,$6,$7)`,
      [id, i + 1, l.id, l.name, l.qty, l.costC === null ? null : centsToDecimal(l.costC), l.sellC === null ? null : centsToDecimal(l.sellC)]);
  }
  await audit(ctx, ACTIONS.KIOSK_PURCHASE_ORDER, 'KIOSK_PURCHASE_ORDER', id, { newValue: ex ? 'DRAFT_SAVED' : 'CREATED', vendorId: st.vendorId, branchId: st.branchId,
    details: { supplier, total: centsToNumber(total), lines: lines.map((l) => `${l.qty} x ${l.name}`) } });
  return { ...(await stockPurchaseOrder(ctx, { poId: id })), message: ex ? 'Purchase order saved.' : `Purchase order ${id} created as a draft.` };
}

/** stock.sendPurchaseOrder: the draft is final and goes to the supplier. */
export async function sendPurchaseOrder(ctx: Ctx, p: { poId?: string }) {
  const { r } = await loadPo(ctx, p.poId, true);
  if (r.status !== 'DRAFT') throw fail('This purchase order has already been sent.');
  await ctx.db.query(`update public.kiosk_purchase_orders set status = 'SENT', sent_at = now(), sent_by = $2, updated_at = now() where id = $1`, [r.id, ctx.p.name]);
  await audit(ctx, ACTIONS.KIOSK_PURCHASE_ORDER, 'KIOSK_PURCHASE_ORDER', r.id, { oldValue: 'DRAFT', newValue: 'SENT', branchId: r.branch_id });
  return { ...(await stockPurchaseOrder(ctx, { poId: r.id })), message: `Purchase order ${r.id} sent. Print it for the supplier.` };
}

/** stock.receivePurchaseOrder: what arrived enters the store (a purchase); the rest stays outstanding. */
export async function receivePurchaseOrder(ctx: Ctx, p: { poId?: string; reference?: string; note?: string; lines?: { stockItemId?: string; quantity?: unknown }[] }) {
  const { r, lines } = await loadPo(ctx, p.poId, true);
  if (!['SENT', 'PARTIAL'].includes(r.status)) throw fail(r.status === 'DRAFT' ? 'Send the purchase order before receiving it.' : 'This purchase order is no longer open.');
  const st = await storeOf(ctx, r.branch_id);
  const got = new Map<string, number>();
  for (const l of p.lines ?? []) {
    if (!trim(l.stockItemId) || l.quantity === undefined || l.quantity === '' || Number(l.quantity) === 0) continue;
    got.set(trim(l.stockItemId), (got.get(trim(l.stockItemId)) ?? 0) + qtyOf(l.quantity));
  }
  if (!got.size) throw fail('Enter the quantities received.');
  const recv: { id: string; name: string; qty: number; costC: number | null; line: PoLine }[] = [];
  for (const [id, qty] of got) {
    const line = lines.find((l) => l.stock_item_id === id);
    if (!line) throw fail('That item is not on this purchase order.');
    const left = line.quantity - line.received;
    if (qty > left) throw fail(`"${line.name}": ${qty} received but only ${left} outstanding on the order.`);
    recv.push({ id, name: line.name, qty, costC: toCentsOrNull(line.unit_cost), line });
  }
  for (const x of recv) {
    await ctx.db.query('update public.kiosk_purchase_order_lines set received = received + $3 where po_id = $1 and line_no = $2', [r.id, x.line.line_no, x.qty]);
    if (x.costC !== null) await ctx.db.query('update public.kiosk_stock_items set unit_cost = $2, updated_at = now() where id = $1', [x.id, centsToDecimal(x.costC)]);
    if (x.line.sell_price !== null && x.line.sell_price !== undefined) await ctx.db.query('update public.kiosk_stock_items set sell_price = $2, updated_at = now() where id = $1', [x.id, x.line.sell_price]);
  }
  const pid = await purchaseInto(ctx, st, r.supplier, trim(p.reference) || null, trim(p.note) || `Received against ${r.id}`, recv, r.id);
  const left = (await ctx.db.query<{ n: number }>('select coalesce(sum(quantity - received),0)::int as n from public.kiosk_purchase_order_lines where po_id = $1', [r.id])).rows[0]!.n;
  const status = left === 0 ? 'RECEIVED' : 'PARTIAL';
  await ctx.db.query(`update public.kiosk_purchase_orders set status = $2, updated_at = now(), closed_at = case when $2 = 'RECEIVED' then now() else closed_at end where id = $1`, [r.id, status]);
  await audit(ctx, ACTIONS.KIOSK_PURCHASE_ORDER, 'KIOSK_PURCHASE_ORDER', r.id, { oldValue: r.status, newValue: status, branchId: r.branch_id,
    details: { purchaseId: pid, received: recv.map((x) => `${x.qty} x ${x.name}`) } });
  const units = recv.reduce((a, x) => a + x.qty, 0);
  return { ...(await stockPurchaseOrder(ctx, { poId: r.id })), purchaseId: pid,
    message: `${units} item${units === 1 ? '' : 's'} received into ${st.name}` + (left ? ` · ${left} still outstanding.` : ' · the order is complete.') };
}

/** stock.closePurchaseOrder: what has not come will not come (closed), or the whole order is cancelled. */
export async function closePurchaseOrder(ctx: Ctx, p: { poId?: string; reason?: string }) {
  const { r } = await loadPo(ctx, p.poId, true);
  if (!['DRAFT', 'SENT', 'PARTIAL'].includes(r.status)) throw fail('This purchase order is already closed.');
  const reason = trim(p.reason);
  if (reason.length < 2) throw fail('Say why the purchase order is closed.');
  const status = r.status === 'PARTIAL' ? 'CLOSED' : 'CANCELLED';
  await ctx.db.query(`update public.kiosk_purchase_orders set status = $2, closed_at = now(), close_reason = $3, updated_at = now() where id = $1`, [r.id, status, reason.slice(0, 300)]);
  await audit(ctx, ACTIONS.KIOSK_PURCHASE_ORDER, 'KIOSK_PURCHASE_ORDER', r.id, { oldValue: r.status, newValue: status, branchId: r.branch_id, details: { reason } });
  return { ...(await stockPurchaseOrder(ctx, { poId: r.id })), message: status === 'CANCELLED' ? `Purchase order ${r.id} cancelled.` : `Purchase order ${r.id} closed; the rest will not be received.` };
}
