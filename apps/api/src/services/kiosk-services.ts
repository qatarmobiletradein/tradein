/**
 * Kiosk Management System, phase 2 (owner request 2026-12-18): Repair and Screen protection at the kiosk,
 * on one catalogue that is configured, not coded.
 *
 *   kiosk.serviceItems       the items this kiosk offers (for every kiosk, or for this kiosk only)
 *   kiosk.saveServiceItem    a kiosk admin adds or changes the items of their own kiosk
 *   admin.kioskServiceItems / admin.saveKioskServiceItem   a platform admin, for every kiosk or one kiosk
 *   kiosk.createOrder        a repair job card (RECEIVED: the customer's problem) or a screen-protection sale
 *                            (COMPLETED, paid at once)
 *   kiosk.diagnoseOrder      the technician's diagnosis, labour price and spare parts from the store (DIAGNOSED)
 *   kiosk.orders / kiosk.order          this kiosk's jobs and one job (with its lines, for the receipt)
 *   kiosk.updateOrder        the customer agrees (IN_PROGRESS: the parts leave the store) -> READY -> DELIVERED (paid),
 *                            or CANCELLED (the parts go back)
 *
 * Every price is the item's price at the time of the order, frozen on the order line; an item marked
 * price_editable takes the price the staff member enters at the counter (a quote).
 */
import { ACTIONS, ADMIN_ONLY, CURRENCY, KIOSK_ROLES, ROLES } from '../../../../packages/domain/src/constants.js';
import { centsToDecimal, centsToNumber, toCents, toCentsOrNull } from '../../../../packages/shared/src/money.js';
import { fail, forbidden, invalid, notFound } from '../../../../packages/shared/src/errors.js';
import { deny } from '../../../../packages/auth/src/authz.js';
import { formatPhone, normalizeImei, trim, truthy } from '../../../../packages/shared/src/text.js';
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
  COMPLETED: 'Completed', CANCELLED: 'Cancelled',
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
  labour_description: string | null; labour_price: string | null; parts_taken: boolean;
  staff_name?: string | null; branch_name?: string | null; vendor_name?: string | null; branch_address?: string | null;
}

function kioskOf(ctx: Ctx): { vendorId: string; branchId: string } {
  if (!KIOSK_ROLES.includes(ctx.p.role) || !ctx.p.vendorId || !ctx.p.branchId) throw forbidden();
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
  const all = truthy(p.includeInactive) && ctx.p.role === ROLES.KIOSK_ADMIN;
  const rows = (await ctx.db.query<ItemRow>(
    `select i.*, b.name as branch_name, st.name as stock_name from public.kiosk_service_items i left join public.branches b on b.id = i.branch_id left join public.kiosk_stock_items st on st.id = i.stock_item_id
      where (i.branch_id is null or i.branch_id = $1) and ($2::text is null or i.service = $2) and ($3 or i.active)
      order by i.service, i.display_order, i.name`, [k.branchId, service, all])).rows;
  return { ok: true, currency: CURRENCY, items: rows.map(itemView), canManage: ctx.p.role === ROLES.KIOSK_ADMIN };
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
 * kiosk.saveServiceItem / admin.saveKioskServiceItem. A kiosk admin creates and changes only the items of their own
 * kiosk (an item for every kiosk is the platform admin's); a platform admin chooses: every kiosk (no branch) or one.
 */
export async function saveServiceItem(ctx: Ctx, p: SaveItem) {
  const isPlatform = ADMIN_ONLY.includes(ctx.p.role);
  const k = isPlatform ? null : kioskOf(ctx);
  if (!isPlatform && ctx.p.role !== ROLES.KIOSK_ADMIN) { deny(ctx, 'kiosk.saveServiceItem', ctx.p.role); throw forbidden(); }

  let existing: ItemRow | undefined;
  if (trim(p.itemId)) {
    existing = (await ctx.db.query<ItemRow>('select * from public.kiosk_service_items where id = $1 for update', [trim(p.itemId)])).rows[0];
    if (!existing) throw notFound('Item not found.');
    if (k && existing.branch_id !== k.branchId) {
      deny(ctx, 'kiosk.serviceItem.scope', existing.id);
      throw fail(existing.branch_id ? 'Item not found.' : 'This item is set by Qatar Mobile for every kiosk. Ask an administrator to change it.');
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

  // Where it applies: a kiosk admin's items are always their own kiosk's.
  let branchId: string | null; let vendorId: string | null;
  if (k) { branchId = k.branchId; vendorId = k.vendorId; }
  else if (p.branchId !== undefined) {
    branchId = trim(p.branchId) || null; vendorId = null;
    if (branchId) {
      const b = (await ctx.db.query<{ vendor_id: string }>('select vendor_id from public.branches where id = $1', [branchId])).rows[0];
      if (!b) throw fail('That kiosk does not exist.');
      vendorId = b.vendor_id;
    }
  } else { branchId = existing?.branch_id ?? null; vendorId = existing?.vendor_id ?? null; }

  // The stock it draws on (optional): an item of the same kiosk, or one for every kiosk.
  let stockItemId: string | null = existing?.stock_item_id ?? null;
  if (p.stockItemId !== undefined) {
    stockItemId = trim(p.stockItemId) || null;
    if (stockItemId) {
      const st = (await ctx.db.query<{ branch_id: string | null }>('select branch_id from public.kiosk_stock_items where id = $1', [stockItemId])).rows[0];
      if (!st || (st.branch_id && st.branch_id !== branchId)) throw fail('That stock item is not in this kiosk\'s store.');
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
  const next = o.service === 'REPAIR' ? REPAIR_FLOW[o.status] ?? [] : (o.status === 'COMPLETED' ? ['CANCELLED'] : []);
  return {
    orderId: o.id, service: o.service, status: o.status, statusLabel: STATUS_LABEL[o.status] ?? o.status, next,
    customerName: o.customer_name ?? '', customerPhone: formatPhone(o.customer_phone), device: o.device ?? '', imei: o.imei ?? '',
    total: centsToNumber(toCentsOrNull(o.total) ?? 0), currency: o.currency?.trim() || CURRENCY,
    paymentMethod: o.payment_method ?? '', paymentReference: o.payment_reference ?? '', paidAt: fmtDateTime(o.paid_at), notes: o.notes ?? '', statusNote: o.status_note ?? '',
    createdAt: fmtDateTime(o.created_at), updatedAt: fmtDateTime(o.updated_at), completedAt: fmtDateTime(o.completed_at),
    complaint: o.complaint ?? '', diagnosis: o.diagnosis ?? '', diagnosedBy: o.diagnosed_by ?? '', diagnosedAt: fmtDateTime(o.diagnosed_at),
    labourDescription: o.labour_description ?? '', labourPrice: o.labour_price === null ? null : centsToNumber(toCentsOrNull(o.labour_price) ?? 0),
    partsTaken: o.parts_taken,
    staffName: o.staff_name ?? '', branchName: o.branch_name ?? '', vendorName: o.vendor_name ?? '', branchAddress: o.branch_address ?? '',
    ...(lines ? { lines: lines.map((l) => ({
      kind: l.kind, itemId: l.item_id ?? '', stockItemId: l.stock_item_id ?? '', name: l.name, quantity: l.quantity, unitPrice: centsToNumber(toCentsOrNull(l.unit_price) ?? 0),
      lineTotal: centsToNumber(toCentsOrNull(l.line_total) ?? 0), warrantyDays: l.warranty_days,
    })) } : {}),
  };
}

const ORDER_SELECT = `select o.*, u.full_name as staff_name, b.name as branch_name, b.address as branch_address, v.name as vendor_name
  from public.kiosk_orders o join public.app_users u on u.id = o.created_by_staff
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

/** A Carrefour kiosk takes no money: the customer pays at Carrefour's (MAF) POS counter (Repair Acknowledgement, clause 04). */
async function paysAtPartnerPos(ctx: Ctx, vendorId: string): Promise<boolean> {
  const v = (await ctx.db.query<{ name: string; code: string | null }>('select name, code from public.vendors where id = $1', [vendorId])).rows[0];
  return !!v && (/carrefour/i.test(v.name) || (v.code ?? '').toUpperCase() === 'CAR');
}

async function paymentFor(ctx: Ctx, vendorId: string, v: unknown, ref: unknown): Promise<{ method: string; reference: string | null }> {
  const m = trim(String(v ?? '')).toUpperCase();
  const reference = trim(String(ref ?? '')) || null;
  if (await paysAtPartnerPos(ctx, vendorId)) {
    if (m !== 'PARTNER_POS') throw fail('At this kiosk the customer pays at the Carrefour POS counter. Choose "Paid at the Carrefour POS".');
    if (!reference) throw fail('Enter the Carrefour POS receipt number.');
    return { method: m, reference };
  }
  if (m !== 'CASH' && m !== 'CARD') throw fail('Choose how the customer paid: cash or card.');
  return { method: m, reference };
}

/** kiosk.createOrder: a repair job (received) or a screen-protection sale (paid and completed now). */
export async function createOrder(ctx: Ctx, p: {
  service?: string; customerId?: string; device?: string; imei?: string; notes?: string; paymentMethod?: string; paymentReference?: string; complaint?: string;
  lines?: { itemId?: string; quantity?: unknown; price?: unknown }[];
}) {
  const k = kioskOf(ctx);
  const service = serviceOf(p.service);
  const cust = (await ctx.db.query<{ id: string; full_name: string; phone: string; status: string }>(
    'select id, full_name, phone, status from public.customers where id = $1', [trim(p.customerId)])).rows[0];
  if (!cust || cust.status !== 'ACTIVE') throw fail('Find or register the customer first.');
  const wanted = (p.lines ?? []).filter((l) => trim(l.itemId));
  const complaint = trim(p.complaint).slice(0, 2000);
  if (service === 'REPAIR' && complaint.length < 3) throw fail('Write the problem as the customer describes it.');
  if (service === 'SCREEN_PROTECTION' && !wanted.length) throw fail('Choose at least one product.');
  if (wanted.length > 20) throw fail('Twenty items at most on one order.');
  const device = trim(p.device).replace(/\s+/g, ' ').slice(0, 160);
  if (service === 'REPAIR' && device.length < 2) throw fail('Enter the device (brand and model).');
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
    if (!it) throw fail('One of the items is not offered at this kiosk any more. Choose again.');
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
  const sale = service === 'SCREEN_PROTECTION';
  const pay = sale ? await paymentFor(ctx, k.vendorId, p.paymentMethod, p.paymentReference) : null;
  const payment = pay ? pay.method : null;

  const id = await nextId(ctx.db, 'KSO');
  await ctx.db.query(
    `insert into public.kiosk_orders (id, service, vendor_id, branch_id, customer_id, customer_name, customer_phone, created_by_staff, device, imei,
       status, total, currency, payment_method, paid_at, notes, completed_at, complaint, parts_taken, payment_reference)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
    [id, service, k.vendorId, k.branchId, cust.id, cust.full_name, cust.phone, ctx.p.principalId, device || null, imei,
      sale ? 'COMPLETED' : 'RECEIVED', centsToDecimal(totalCents), CURRENCY, payment, sale ? new Date() : null, trim(p.notes) || null,
      sale ? new Date() : null, complaint || null, sale, pay ? pay.reference : null]);
  for (const l of lines) {
    await ctx.db.query(
      `insert into public.kiosk_order_lines (order_id, line_no, item_id, name, quantity, unit_price, line_total, warranty_days, stock_item_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [id, l.no, l.item.id, l.item.name, l.qty, centsToDecimal(l.unit), centsToDecimal(l.total), l.item.warranty_days, l.item.stock_item_id]);
    // A product sold leaves this kiosk's store now; a repair's parts leave when the customer agrees.
    if (sale && l.item.stock_item_id) await moveStock(ctx, k.branchId, l.item.stock_item_id, -l.qty, 'SALE', { orderId: id, refuseShort: true, label: l.item.name });
  }
  await audit(ctx, ACTIONS.KIOSK_ORDER_CREATED, 'KIOSK_ORDER', id, {
    newValue: centsToNumber(totalCents), vendorId: k.vendorId, branchId: k.branchId,
    details: { service, customerId: cust.id, items: lines.map((l) => `${l.qty} x ${l.item.name}`), paymentMethod: payment },
  });
  const o = await loadOrder(ctx, id);
  return { ok: true, order: orderView(o, await orderLines(ctx, id)),
    message: sale ? 'Sale completed. Print the receipt.' : 'Job card opened. Print it for the customer, then diagnose the device.' };
}

/**
 * kiosk.diagnoseOrder: the technician examined the device. The job card gets the diagnosis, the labour (a description
 * and a price the technician sets) and the spare parts from this kiosk's store at the store's selling price (optionally
 * catalogue repairs). It can be revised until the customer agrees.
 */
export async function diagnoseOrder(ctx: Ctx, p: {
  orderId: string; diagnosis?: string; labourDescription?: string; labourPrice?: unknown;
  parts?: { stockItemId?: string; quantity?: unknown }[]; items?: { itemId?: string; quantity?: unknown; price?: unknown }[];
}) {
  const k = kioskOf(ctx);
  const o = await loadOrder(ctx, p.orderId, true);
  if (o.service !== 'REPAIR') throw fail('Only a repair job card is diagnosed.');
  if (o.status !== 'RECEIVED' && o.status !== 'DIAGNOSED') throw fail('The customer has already agreed to this job card.');
  const diagnosis = trim(p.diagnosis).slice(0, 2000);
  if (diagnosis.length < 3) throw fail('Write the diagnosis.');
  let labour = 0;
  if (p.labourPrice !== undefined && p.labourPrice !== '' && p.labourPrice !== null) {
    try { labour = toCents(p.labourPrice); } catch { throw invalid('Enter the labour price as an amount.'); }
    if (labour < 0) throw fail('The labour price cannot be negative.');
  }
  const labourDesc = trim(p.labourDescription).slice(0, 200) || 'Labour';

  const lines: { kind: string; itemId: string | null; stockItemId: string | null; name: string; qty: number; unit: number; warranty: number | null }[] = [];
  if (labour > 0) lines.push({ kind: 'LABOUR', itemId: null, stockItemId: null, name: labourDesc, qty: 1, unit: labour, warranty: null });
  const parts = (p.parts ?? []).filter((x) => trim(x.stockItemId));
  if (parts.length > 30) throw fail('Thirty parts at most.');
  if (parts.length) {
    const rows = (await ctx.db.query<{ id: string; name: string; sell_price: string; branch_id: string | null; section: string; active: boolean }>(
      'select id, name, sell_price, branch_id, section, active from public.kiosk_stock_items where id = any($1::text[])', [parts.map((x) => trim(x.stockItemId))])).rows;
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const x of parts) {
      const st = byId.get(trim(x.stockItemId));
      if (!st || !st.active || (st.branch_id && st.branch_id !== k.branchId)) throw fail('One of the parts is not in this kiosk\'s store.');
      const qty = x.quantity === undefined || x.quantity === '' ? 1 : Number(x.quantity);
      if (!Number.isInteger(qty) || qty < 1 || qty > 99) throw fail('Quantity is a whole number from 1 to 99.');
      lines.push({ kind: 'PART', itemId: null, stockItemId: st.id, name: st.name, qty, unit: toCentsOrNull(st.sell_price) ?? 0, warranty: null });
    }
  }
  const items = (p.items ?? []).filter((x) => trim(x.itemId));
  if (items.length) {
    const rows = (await ctx.db.query<ItemRow>(
      `select * from public.kiosk_service_items where id = any($1::text[]) and active and service = 'REPAIR' and (branch_id is null or branch_id = $2)`,
      [items.map((x) => trim(x.itemId)), k.branchId])).rows;
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const x of items) {
      const it = byId.get(trim(x.itemId));
      if (!it) throw fail('One of the repairs is not offered at this kiosk any more.');
      const qty = x.quantity === undefined || x.quantity === '' ? 1 : Number(x.quantity);
      if (!Number.isInteger(qty) || qty < 1 || qty > 99) throw fail('Quantity is a whole number from 1 to 99.');
      let unit = toCentsOrNull(it.price) ?? 0;
      if (it.price_editable && x.price !== undefined && x.price !== '' && x.price !== null) {
        try { unit = toCents(x.price); } catch { throw invalid(`Enter the price of "${it.name}" as an amount.`); }
      }
      lines.push({ kind: 'ITEM', itemId: it.id, stockItemId: it.stock_item_id, name: it.name, qty, unit, warranty: it.warranty_days });
    }
  }
  if (!lines.length) throw fail('Add the labour price or at least one part.');
  const total = lines.reduce((a, l) => a + l.unit * l.qty, 0);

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
    `update public.kiosk_orders set status = 'DIAGNOSED', diagnosis = $2, diagnosed_by = $3, diagnosed_at = now(), labour_description = $4,
       labour_price = $5, total = $6, updated_at = now() where id = $1`,
    [o.id, diagnosis, ctx.p.name, labourDesc, centsToDecimal(labour), centsToDecimal(total)]);
  await audit(ctx, ACTIONS.KIOSK_ORDER_STATUS, 'KIOSK_ORDER', o.id, {
    oldValue: o.status, newValue: 'DIAGNOSED', vendorId: k.vendorId, branchId: k.branchId,
    details: { total: centsToNumber(total), labour: centsToNumber(labour), parts: lines.filter((l) => l.kind === 'PART').map((l) => `${l.qty} x ${l.name}`) },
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

/** kiosk.updateOrder: the next step of a repair; delivered means paid. A completed sale can only be cancelled (refund). */
export async function updateOrder(ctx: Ctx, p: { orderId: string; status?: string; note?: string; paymentMethod?: string; paymentReference?: string; finalPrice?: unknown }) {
  const k = kioskOf(ctx);
  const o = await loadOrder(ctx, p.orderId, true);
  const to = trim(p.status).toUpperCase();
  const allowed = o.service === 'REPAIR' ? REPAIR_FLOW[o.status] ?? [] : (o.status === 'COMPLETED' ? ['CANCELLED'] : []);
  if (!allowed.includes(to)) throw fail(`This order is "${STATUS_LABEL[o.status] ?? o.status}" and cannot move to "${STATUS_LABEL[to] ?? to}".`);
  if (to === 'CANCELLED' && o.service === 'SCREEN_PROTECTION' && ctx.p.role !== ROLES.KIOSK_ADMIN) {
    deny(ctx, 'kiosk.order.refund', o.id);
    throw fail('Only the kiosk admin can cancel a completed sale.');
  }
  const note = trim(p.note);
  if (to === 'CANCELLED' && !note) throw fail('Say why the order is cancelled.');
  let total = toCentsOrNull(o.total) ?? 0;
  let payment: string | null = o.payment_method;
  let paymentRef: string | null = o.payment_reference;
  let paidAt: Date | null = o.paid_at;
  if (to === 'DELIVERED') {
    const pay = await paymentFor(ctx, k.vendorId, p.paymentMethod, p.paymentReference);
    payment = pay.method; paymentRef = pay.reference;
    paidAt = new Date();
    // A quoted repair can be settled at its final price when it is collected.
    if (p.finalPrice !== undefined && p.finalPrice !== '' && p.finalPrice !== null) {
      let f: number;
      try { f = toCents(p.finalPrice); } catch { throw invalid('Enter the final price as an amount.'); }
      if (f < 0) throw fail('The price cannot be negative.');
      if (f !== total) {
        const editable = (await ctx.db.query('select 1 from public.kiosk_order_lines l join public.kiosk_service_items i on i.id = l.item_id where l.order_id = $1 and i.price_editable limit 1', [o.id])).rowCount;
        if (!editable && ctx.p.role !== ROLES.KIOSK_ADMIN) { deny(ctx, 'kiosk.order.finalPrice', o.id); throw fail('Only the kiosk admin can change the price of this repair.'); }
        if (!note) throw fail('Say why the final price is different.');
        total = f;
      }
    }
  }
  const done = to === 'DELIVERED' || to === 'CANCELLED';
  let partsTaken = o.parts_taken;
  // The customer agreed: the parts on the job card leave the store.
  if (to === 'IN_PROGRESS' && !o.parts_taken) {
    const parts = (await ctx.db.query<{ stock_item_id: string; quantity: number; name: string }>(
      'select stock_item_id, quantity, name from public.kiosk_order_lines where order_id = $1 and stock_item_id is not null', [o.id])).rows;
    for (const t of parts) await moveStock(ctx, k.branchId, t.stock_item_id, -t.quantity, 'REPAIR', { orderId: o.id, refuseShort: true, label: t.name });
    partsTaken = true;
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

/* ---------------------------------------------------------------- the kiosk's store */

export const STOCK_SECTIONS = ['SPARE_PARTS', 'PROTECTION'] as const;
const SECTION_LABEL: Record<string, string> = { RECEIVED_DEVICES: 'Received devices', SPARE_PARTS: 'Spare parts', PROTECTION: 'Protection and packaging' };

interface StockRow {
  id: string; section: string; name: string; sku: string | null; category: string | null; unit_cost: string | null; low_stock_level: number; sell_price: string;
  vendor_id: string | null; branch_id: string | null; active: boolean; updated_at: Date; updated_by: string | null;
  quantity?: number | null; branch_name?: string | null;
}

function stockView(r: StockRow) {
  const q = Number(r.quantity ?? 0);
  return {
    stockItemId: r.id, section: r.section, sectionLabel: SECTION_LABEL[r.section] ?? r.section, name: r.name, sku: r.sku ?? '',
    category: r.category ?? '', unitCost: r.unit_cost === null ? null : centsToNumber(toCentsOrNull(r.unit_cost) ?? 0),
    sellPrice: centsToNumber(toCentsOrNull(r.sell_price) ?? 0), lowStockLevel: r.low_stock_level, quantity: q, low: q <= r.low_stock_level, scope: r.branch_id ? 'KIOSK' : 'ALL',
    branchId: r.branch_id ?? '', branchName: r.branch_name ?? '', active: r.active, updatedAt: fmtDateTime(r.updated_at),
  };
}

/** One stock movement: the level changes and the movement is recorded, in the caller's transaction. */
export async function moveStock(ctx: Ctx, branchId: string, stockItemId: string, change: number, reason: string,
  o: { orderId?: string; note?: string; refuseShort?: boolean; label?: string } = {}) {
  if (!change) return 0;
  await ctx.db.query(
    `insert into public.kiosk_stock_levels (branch_id, stock_item_id, quantity) values ($1, $2, 0) on conflict (branch_id, stock_item_id) do nothing`,
    [branchId, stockItemId]);
  const cur = (await ctx.db.query<{ quantity: number }>(
    'select quantity from public.kiosk_stock_levels where branch_id = $1 and stock_item_id = $2 for update', [branchId, stockItemId])).rows[0]!;
  const after = cur.quantity + change;
  if (after < 0 && o.refuseShort) throw fail(`Not enough "${o.label ?? 'stock'}" in this kiosk's store (${cur.quantity} left). Receive stock first.`);
  if (after < 0) throw fail(`The store cannot go below zero (${cur.quantity} left).`);
  await ctx.db.query('update public.kiosk_stock_levels set quantity = $3, updated_at = now() where branch_id = $1 and stock_item_id = $2',
    [branchId, stockItemId, after]);
  await ctx.db.query(
    `insert into public.kiosk_stock_moves (branch_id, stock_item_id, change, quantity_after, reason, order_id, note, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8)`, [branchId, stockItemId, change, after, reason, o.orderId ?? null, o.note ?? null, ctx.p.name]);
  return after;
}

/** kiosk.stock: this kiosk's store, by section. RECEIVED_DEVICES lists the trade-in devices received at this kiosk. */
export async function kioskStock(ctx: Ctx, p: { section?: string }) {
  const k = kioskOf(ctx);
  const section = trim(p.section).toUpperCase() || 'SPARE_PARTS';
  if (section === 'RECEIVED_DEVICES') {
    const rows = (await ctx.db.query<{ id: string; brand_snapshot: string | null; model_snapshot: string | null; storage_snapshot: string | null;
      color_snapshot: string | null; imei: string | null; status: string; device_received_at: Date | null; final_customer_value: string | null; customer_name: string | null }>(
      `select id, brand_snapshot, model_snapshot, storage_snapshot, color_snapshot, imei, status, device_received_at, final_customer_value, customer_name
         from public.trade_ins where branch_id = $1 and device_received and collected_at is null
        order by device_received_at desc nulls last limit 300`, [k.branchId])).rows;
    return {
      ok: true, section, sectionLabel: SECTION_LABEL[section], currency: CURRENCY,
      devices: rows.map((r) => ({
        tradeInId: r.id, device: [r.brand_snapshot, r.model_snapshot, r.storage_snapshot].filter(Boolean).join(' '), color: r.color_snapshot ?? '',
        imei: r.imei ?? '', status: r.status, statusLabel: r.status.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()),
        receivedAt: fmtDateTime(r.device_received_at), value: centsToNumber(toCentsOrNull(r.final_customer_value) ?? 0), customer: r.customer_name ?? '',
      })),
    };
  }
  if (!(STOCK_SECTIONS as readonly string[]).includes(section)) throw invalid('Choose a section of the store.');
  const rows = (await ctx.db.query<StockRow>(
    `select s.*, coalesce(l.quantity, 0) as quantity, b.name as branch_name from public.kiosk_stock_items s
       left join public.kiosk_stock_levels l on l.stock_item_id = s.id and l.branch_id = $1
       left join public.branches b on b.id = s.branch_id
      where (s.branch_id is null or s.branch_id = $1) and s.section = $2 and (s.active or coalesce(l.quantity, 0) <> 0)
      order by s.name`, [k.branchId, section])).rows;
  return { ok: true, section, sectionLabel: SECTION_LABEL[section], currency: CURRENCY, items: rows.map(stockView), canManage: ctx.p.role === ROLES.KIOSK_ADMIN };
}

/** admin.kioskStockItems: every stock item, and each kiosk's level. */
export async function adminStockItems(ctx: Ctx, p: { section?: string }) {
  const section = trim(p.section).toUpperCase() || null;
  const rows = (await ctx.db.query<StockRow & { total: number }>(
    `select s.*, b.name as branch_name, (select coalesce(sum(quantity),0)::int from public.kiosk_stock_levels l where l.stock_item_id = s.id) as quantity
       from public.kiosk_stock_items s left join public.branches b on b.id = s.branch_id
      where ($1::text is null or s.section = $1) order by s.section, s.name`, [section])).rows;
  return { ok: true, currency: CURRENCY, items: rows.map(stockView) };
}

/** kiosk.saveStockItem / admin.saveKioskStockItem: same rules as the service items. */
export async function saveStockItem(ctx: Ctx, p: { stockItemId?: string; section?: string; name?: string; sku?: string; category?: string;
  unitCost?: unknown; sellPrice?: unknown; lowStockLevel?: unknown; branchId?: string; active?: boolean }) {
  const isPlatform = ADMIN_ONLY.includes(ctx.p.role);
  const k = isPlatform ? null : kioskOf(ctx);
  if (!isPlatform && ctx.p.role !== ROLES.KIOSK_ADMIN) { deny(ctx, 'kiosk.saveStockItem', ctx.p.role); throw forbidden(); }
  let ex: StockRow | undefined;
  if (trim(p.stockItemId)) {
    ex = (await ctx.db.query<StockRow>('select * from public.kiosk_stock_items where id = $1 for update', [trim(p.stockItemId)])).rows[0];
    if (!ex) throw notFound('Item not found.');
    if (k && ex.branch_id !== k.branchId) {
      deny(ctx, 'kiosk.stockItem.scope', ex.id);
      throw fail(ex.branch_id ? 'Item not found.' : 'This item is set by Qatar Mobile for every kiosk. Ask an administrator to change it.');
    }
  }
  const section = ex ? ex.section : trim(p.section).toUpperCase();
  if (!(STOCK_SECTIONS as readonly string[]).includes(section)) throw fail('Choose the section: spare parts, or protection and packaging.');
  const name = p.name !== undefined ? trim(p.name).replace(/\s+/g, ' ') : ex?.name ?? '';
  if (name.length < 2 || name.length > 120) throw fail('Give the item a name (2 to 120 characters).');
  let cost: string | null = ex?.unit_cost ?? null;
  if (p.unitCost !== undefined) {
    if (p.unitCost === '' || p.unitCost === null) cost = null;
    else { let c: number; try { c = toCents(p.unitCost); } catch { throw invalid('Enter the cost as an amount.'); } if (c < 0) throw fail('The cost cannot be negative.'); cost = centsToDecimal(c); }
  }
  let sell = ex ? (toCentsOrNull(ex.sell_price) ?? 0) : 0;
  if (p.sellPrice !== undefined && p.sellPrice !== '' && p.sellPrice !== null) {
    try { sell = toCents(p.sellPrice); } catch { throw invalid('Enter the selling price as an amount.'); }
    if (sell < 0) throw fail('The selling price cannot be negative.');
  }
  const low = p.lowStockLevel !== undefined && p.lowStockLevel !== '' ? Number(p.lowStockLevel) : ex?.low_stock_level ?? 0;
  if (!Number.isInteger(low) || low < 0 || low > 100000) throw fail('The low-stock level is a whole number.');
  let branchId: string | null; let vendorId: string | null;
  if (k) { branchId = k.branchId; vendorId = k.vendorId; }
  else if (p.branchId !== undefined) {
    branchId = trim(p.branchId) || null; vendorId = null;
    if (branchId) {
      const b = (await ctx.db.query<{ vendor_id: string }>('select vendor_id from public.branches where id = $1', [branchId])).rows[0];
      if (!b) throw fail('That kiosk does not exist.');
      vendorId = b.vendor_id;
    }
  } else { branchId = ex?.branch_id ?? null; vendorId = ex?.vendor_id ?? null; }
  const sku = p.sku !== undefined ? trim(p.sku) || null : ex?.sku ?? null;
  const category = p.category !== undefined ? trim(p.category) || null : ex?.category ?? null;
  const active = p.active !== undefined ? truthy(p.active) : ex?.active ?? true;
  let id: string;
  if (ex) {
    id = ex.id;
    await ctx.db.query(`update public.kiosk_stock_items set name=$2, sku=$3, category=$4, unit_cost=$5, low_stock_level=$6, vendor_id=$7, branch_id=$8,
      active=$9, updated_at=now(), updated_by=$10, sell_price=$11 where id=$1`, [id, name, sku, category, cost, low, vendorId, branchId, active, ctx.p.name, centsToDecimal(sell)]);
  } else {
    id = await nextId(ctx.db, 'KST');
    await ctx.db.query(`insert into public.kiosk_stock_items (id, section, name, sku, category, unit_cost, low_stock_level, vendor_id, branch_id, active, updated_by, sell_price)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [id, section, name, sku, category, cost, low, vendorId, branchId, active, ctx.p.name, centsToDecimal(sell)]);
  }
  await audit(ctx, ACTIONS.KIOSK_STOCK_ITEM_SAVED, 'KIOSK_STOCK_ITEM', id, {
    newValue: { section, name, active, branchId }, vendorId: vendorId ?? undefined, branchId: branchId ?? undefined,
  });
  return { ok: true, stockItemId: id, message: ex ? 'Saved.' : 'Item added to the store.' };
}

/** kiosk.moveStock: stock received at the kiosk (any kiosk staff), or a count correction (kiosk admin, with a reason). */
export async function kioskMoveStock(ctx: Ctx, p: { stockItemId?: string; quantity?: unknown; reason?: string; note?: string }) {
  const k = kioskOf(ctx);
  const st = (await ctx.db.query<{ id: string; branch_id: string | null; name: string }>(
    'select id, branch_id, name from public.kiosk_stock_items where id = $1', [trim(p.stockItemId)])).rows[0];
  if (!st || (st.branch_id && st.branch_id !== k.branchId)) throw notFound('Item not found.');
  const reason = trim(p.reason).toUpperCase() || 'RECEIVED';
  const q = Number(p.quantity);
  if (!Number.isInteger(q) || q === 0 || Math.abs(q) > 100000) throw fail('Enter a whole quantity.');
  const note = trim(p.note);
  if (reason === 'RECEIVED') { if (q < 0) throw fail('Received stock is a positive quantity.'); }
  else if (reason === 'ADJUSTMENT') {
    if (ctx.p.role !== ROLES.KIOSK_ADMIN) { deny(ctx, 'kiosk.stock.adjust', st.id); throw fail('Only the kiosk admin can correct the count.'); }
    if (!note) throw fail('Say why the count is corrected.');
  } else throw fail('Choose: received, or a correction.');
  const after = await moveStock(ctx, k.branchId, st.id, q, reason, { note: note || undefined });
  await audit(ctx, ACTIONS.KIOSK_STOCK_MOVED, 'KIOSK_STOCK_ITEM', st.id, {
    newValue: after, vendorId: k.vendorId, branchId: k.branchId, details: { change: q, reason, note: note || undefined },
  });
  return { ok: true, quantity: after, message: `${st.name}: ${after} in the store.` };
}

/**
 * kiosk.stockCount: a barcode stock count (owner request 2026-12-18). The staff scan each item's barcode
 * (its SKU) and the counted quantities are compared with the store; the kiosk admin applies the
 * differences as corrections, each one a recorded movement noted "Stock count".
 */
export async function kioskStockCount(ctx: Ctx, p: { section?: string; counts?: { stockItemId?: string; counted?: unknown }[]; note?: string; apply?: boolean }) {
  const k = kioskOf(ctx);
  const section = trim(p.section).toUpperCase() || 'SPARE_PARTS';
  if (!(STOCK_SECTIONS as readonly string[]).includes(section)) throw invalid('Choose a section of the store.');
  const counts = new Map<string, number>();
  for (const c of p.counts ?? []) {
    const n = Number(c.counted);
    if (!Number.isInteger(n) || n < 0 || n > 100000) throw fail('Counts are whole numbers, 0 or more.');
    counts.set(trim(c.stockItemId), n);
  }
  const rows = (await ctx.db.query<StockRow>(
    `select s.*, coalesce(l.quantity, 0) as quantity, null as branch_name from public.kiosk_stock_items s
       left join public.kiosk_stock_levels l on l.stock_item_id = s.id and l.branch_id = $1
      where (s.branch_id is null or s.branch_id = $1) and s.section = $2 and (s.active or coalesce(l.quantity, 0) <> 0)
      order by s.name`, [k.branchId, section])).rows;
  for (const id of counts.keys()) if (!rows.some((r) => r.id === id)) throw notFound('Item not found.');
  // Items not scanned count as 0: a count covers the whole section.
  const lines = rows.map((r) => {
    const expected = Number(r.quantity ?? 0); const counted = counts.get(r.id) ?? 0;
    return { stockItemId: r.id, name: r.name, sku: r.sku ?? '', expected, counted, difference: counted - expected };
  });
  const diffs = lines.filter((l) => l.difference !== 0);
  if (!p.apply) return { ok: true, section, sectionLabel: SECTION_LABEL[section], lines, differences: diffs.length, applied: false };
  if (ctx.p.role !== ROLES.KIOSK_ADMIN) { deny(ctx, 'kiosk.stock.count', section); throw fail('Only the kiosk admin can apply a stock count.'); }
  const note = ('Stock count' + (trim(p.note) ? ': ' + trim(p.note) : '')).slice(0, 500);
  for (const d of diffs) {
    const after = await moveStock(ctx, k.branchId, d.stockItemId, d.difference, 'ADJUSTMENT', { note });
    await audit(ctx, ACTIONS.KIOSK_STOCK_MOVED, 'KIOSK_STOCK_ITEM', d.stockItemId, {
      newValue: after, vendorId: k.vendorId, branchId: k.branchId, details: { change: d.difference, reason: 'ADJUSTMENT', note, count: d.counted },
    });
  }
  return { ok: true, section, sectionLabel: SECTION_LABEL[section], lines, differences: diffs.length, applied: true,
    message: diffs.length ? `Stock count applied: ${diffs.length} item${diffs.length === 1 ? '' : 's'} corrected.` : 'Stock count matches the store. Nothing to correct.' };
}

/* ---------- handover of received devices to Qatar Mobile (owner request 2026-12-18) ----------
   The kiosk hands its received devices to Qatar Mobile's storekeeper: one confirmation creates the
   collection note and marks every device on it collected (the existing collection records), and the
   handover receipt is printed for the storekeeper to sign. */
const HANDOVER_ELIGIBLE = `t.branch_id = $1 and t.voucher_id is not null and t.collected_at is null and t.status = 'READY_FOR_COLLECTION'
  and not exists (select 1 from public.collection_items i join public.collections c on c.id = i.batch_id
                   where i.trade_in_id = t.id and i.item_status = 'PENDING' and c.status in ('DRAFT','READY_FOR_COLLECTION','PARTIALLY_COLLECTED','COLLECTION_EXCEPTION'))`;

/** kiosk.handovers: the devices ready to hand over, and this kiosk's past handovers. */
export async function kioskHandovers(ctx: Ctx) {
  const k = kioskOf(ctx);
  const ready = (await ctx.db.query<{ id: string; brand_snapshot: string | null; model_snapshot: string | null; storage_snapshot: string | null; imei: string | null;
    final_customer_value: string | null; device_received_at: Date | null }>(
    `select t.id, t.brand_snapshot, t.model_snapshot, t.storage_snapshot, t.imei, t.final_customer_value, t.device_received_at
       from public.trade_ins t where ${HANDOVER_ELIGIBLE} order by t.device_received_at nulls last, t.id`, [k.branchId])).rows;
  const past = (await ctx.db.query<{ id: string; device_count: number; collected_device_count: number; customer_value_total: string; collected_at: Date | null; created_at: Date; notes: string | null }>(
    `select id, device_count, collected_device_count, customer_value_total, collected_at, created_at, notes from public.collections
      where branch_id = $1 order by created_at desc limit 50`, [k.branchId])).rows;
  return {
    ok: true, currency: CURRENCY,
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

/** kiosk.handover: confirm the transfer of the chosen devices to Qatar Mobile's storekeeper. */
export async function kioskHandover(ctx: Ctx, p: { tradeInIds?: string[]; storekeeper?: string; note?: string }) {
  const k = kioskOf(ctx);
  const storekeeper = trim(p.storekeeper);
  if (storekeeper.length < 2) throw fail('Enter the name of Qatar Mobile\u2019s storekeeper who receives the devices.');
  const ids = (p.tradeInIds ?? []).map((x) => trim(x)).filter(Boolean);
  if (!ids.length) throw fail('Choose the devices to hand over.');
  const ok = (await ctx.db.query<{ id: string }>(`select t.id from public.trade_ins t where ${HANDOVER_ELIGIBLE} and t.id = any($2::text[])`, [k.branchId, ids])).rows;
  if (ok.length !== new Set(ids).size) throw fail('Some of those devices are not in this kiosk\u2019s store or are already handed over. Refresh and try again.');
  const note = `Handed over at the kiosk by ${ctx.p.name} · Qatar Mobile storekeeper: ${storekeeper}` + (trim(p.note) ? ` · ${trim(p.note)}` : '');
  const made = await createBatch(ctx, { vendorId: k.vendorId, branchId: k.branchId, tradeInIds: ids, notes: note });
  await markCollected(ctx, made.batchId, { items: [] });
  await ctx.db.query(`update public.trade_ins set collected_by = $2 where collection_batch_id = $1 and collected_at is not null`,
    [made.batchId, `${storekeeper} (Qatar Mobile storekeeper) · handed over by ${ctx.p.name} (${ctx.p.principalId})`]);
  const doc = await kioskHandoverDoc(ctx, { handoverId: made.batchId });
  return { ...doc, message: `${made.deviceCount} device${made.deviceCount === 1 ? '' : 's'} handed over to Qatar Mobile. Print the receipt for the storekeeper to sign.` };
}

/** kiosk.handoverDoc: the handover receipt (reprint). */
export async function kioskHandoverDoc(ctx: Ctx, p: { handoverId?: string }) {
  const k = kioskOf(ctx);
  const b = (await ctx.db.query<{ id: string; branch_id: string | null; notes: string | null; collected_at: Date | null; created_at: Date; customer_value_total: string;
    vendor_name: string; branch_name: string | null }>(
    `select c.id, c.branch_id, c.notes, c.collected_at, c.created_at, c.customer_value_total, v.name as vendor_name, br.name as branch_name
       from public.collections c join public.vendors v on v.id = c.vendor_id left join public.branches br on br.id = c.branch_id where c.id = $1`, [trim(p.handoverId)])).rows[0];
  if (!b || b.branch_id !== k.branchId) throw notFound('Handover not found.');
  const lines = (await ctx.db.query<{ trade_in_id: string; device_snapshot: string | null; imei: string | null; grade_code: string | null; customer_value: string; item_status: string }>(
    `select trade_in_id, device_snapshot, imei, grade_code, customer_value, item_status from public.collection_items where batch_id = $1 order by trade_in_id`, [b.id])).rows;
  const by = /Handed over at the kiosk by ([^·]+)/.exec(b.notes ?? '');
  return {
    ok: true, handover: {
      handoverId: b.id, at: fmtDateTime(b.collected_at ?? b.created_at), vendorName: b.vendor_name, branchName: b.branch_name ?? '',
      handedOverBy: by ? by[1].trim() : '', storekeeper: storekeeperOf(b.notes), currency: CURRENCY,
      total: centsToNumber(toCentsOrNull(b.customer_value_total) ?? 0),
      lines: lines.map((l) => ({ tradeInId: l.trade_in_id, device: l.device_snapshot ?? '', imei: l.imei ?? '', grade: l.grade_code ?? '',
        value: centsToNumber(toCentsOrNull(l.customer_value) ?? 0), status: l.item_status })),
    },
  };
}

/** kiosk.stockMoves: the last movements of this kiosk's store (one item, or all). */
export async function kioskStockMoves(ctx: Ctx, p: { stockItemId?: string }) {
  const k = kioskOf(ctx);
  const rows = (await ctx.db.query<{ id: string; name: string; change: number; quantity_after: number; reason: string; order_id: string | null;
    note: string | null; created_by: string | null; created_at: Date }>(
    `select m.id, s.name, m.change, m.quantity_after, m.reason, m.order_id, m.note, m.created_by, m.created_at
       from public.kiosk_stock_moves m join public.kiosk_stock_items s on s.id = m.stock_item_id
      where m.branch_id = $1 and ($2::text is null or m.stock_item_id = $2) order by m.id desc limit 200`, [k.branchId, trim(p.stockItemId) || null])).rows;
  return { ok: true, moves: rows.map((m) => ({ name: m.name, change: m.change, quantityAfter: m.quantity_after, reason: m.reason,
    orderId: m.order_id ?? '', note: m.note ?? '', by: m.created_by ?? '', at: fmtDateTime(m.created_at) })) };
}
