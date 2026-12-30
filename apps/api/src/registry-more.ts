/**
 * Registry entries for every 3.1 action outside the vertical slice:
 * staff, customers, partners/branches, catalogue, pricing, grade and
 * inspection rules, imports, reports, dashboards, search, audit, settings.
 * Same names, same role lists, same idempotency targets as 06_RBAC.gs.
 */
import { z } from 'zod';
import { ADMIN_ONLY, ANY_STAFF, COUNTER_ROLES, USER_MANAGERS, STOCK_MANAGERS, STOCK_OVERSEERS, FINANCE_PAYERS, FINANCE_READERS, OWNER_APPROVERS, ROLES, VENDOR_ANY, VENDOR_FINANCE, VENDOR_MGMT } from '../../../packages/domain/src/constants.js';
import { empty, flag, id, limit, money, optId, optText, text, ymd } from '../../../packages/validation/src/index.js';
import type { ActionDef } from './runner.js';
import * as catalog from './services/catalog.js';
import * as catalogFile from './services/catalog-import-file.js';
import * as insp from './services/inspections.js';
import * as misc from './services/misc.js';
import * as people from './services/people.js';
import * as pricing from './services/pricing.js';
import * as reports from './services/reports.js';
import * as workflow from './services/workflow.js';
import * as payouts from './services/payouts.js';
import * as orders from './services/orders.js';
import * as customerAuth from './services/customer-auth.js';
import * as staffAuth from './services/staff-auth.js';
import * as kiosk from './services/kiosk.js';
import * as sheets from './services/stock-sheets.js';
import * as salesReports from './services/sales-reports.js';
import * as khist from './services/kiosk-history.js';
import * as ksvc from './services/kiosk-services.js';
import { S } from '../../../packages/validation/src/index.js';
import { APP_VERSION, ROLES as R } from '../../../packages/domain/src/constants.js';

const loose = (shape: z.ZodRawShape) => z.object(shape);
const reportSchema = loose({
  reportType: optText(20), groupBy: optText(20), vendorId: optId, branchId: optId, status: optText(40), grade: optText(8),
  brand: optText(80), model: optText(120), from: ymd, to: ymd, billableOnly: flag, includeRows: flag, asCsv: flag,
});
const staffSchema = loose({
  mode: optText(20), userId: optId, phone: optText(32), fullName: optText(120), role: optText(30), vendorId: z.string().trim().max(64).optional(),
  branchId: z.string().trim().max(64).optional(), status: optText(30), email: optText(200), username: optText(40), notes: optText(1000), reason: optText(500), decision: optText(20),
});
const serviceItemSchema = loose({
  itemId: optId, service: optText(30), name: optText(120), nameAr: optText(120), category: optText(60), description: optText(500),
  price: z.union([z.number(), z.string().max(20)]).optional(), priceEditable: flag, warrantyDays: z.union([z.number(), z.string().max(20)]).optional(), branchId: z.string().trim().max(64).optional(), active: flag,
  displayOrder: z.union([z.number(), z.string().max(20)]).optional(), stockItemId: z.string().trim().max(64).optional(),
});
const stockItemSchema = loose({
  stockItemId: optId, section: optText(30), name: optText(120), sku: optText(60), category: optText(60), unitCost: z.union([z.number(), z.string().max(20)]).optional(), sellPrice: z.union([z.number(), z.string().max(20)]).optional(),
  lowStockLevel: z.union([z.number(), z.string().max(20)]).optional(), branchId: z.string().trim().max(64).optional(), active: flag,
  brandId: z.string().trim().max(64).optional(), brand: optText(80), collection: optText(40), model: optText(120), replacementPrice: z.union([z.number(), z.string().max(20), z.null()]).optional(),
  opening: z.array(loose({ branchId: id, quantity: z.union([z.number(), z.string().max(20)]).optional() })).max(50).optional(),
});
const importRows = z.array(z.record(z.string().max(40), z.union([z.string().max(300), z.number(), z.null()]))).max(5000);
const dataUrl = z.string().max(4_000_000);

const receiptData = z.string().max(7_500_000); // a 5 MB file as base64 / data URL

const orderFilters = {
  vendorId: optId, branchId: optId, from: ymd, to: ymd, status: optText(40), payoutMethod: optText(30), issuanceStatus: optText(30),
  ackStatus: optText(20), settlementStatus: optText(30), search: optText(100), dateField: optText(20),
};
const ORDER_READERS = [...VENDOR_ANY, R.ACCOUNTANT] as const;
/** The counter sales and the stores' stock: Qatar Mobile, and the counters (their staff: own branch only, in the service). */
const SALES_READERS = [R.SUPER_ADMIN, R.QM_ADMIN, R.ACCOUNTANT, R.STOCK_MANAGER, R.SUPERVISOR, ...COUNTER_ROLES] as const;
/** Costs and profit: not at a counter. */
const ANALYSIS_READERS = [R.SUPER_ADMIN, R.QM_ADMIN, R.ACCOUNTANT, R.STOCK_MANAGER, R.SUPERVISOR] as const;
const salesQuery = { period: optText(10), from: ymd, to: ymd, branchId: optId, service: optText(30), view: optText(10), format: optText(4) };
const stockQuery = { branchId: optId, section: optText(30), status: optText(10), format: optText(4) };
const REPORT_READERS = [R.SUPER_ADMIN, R.QM_ADMIN, R.ACCOUNTANT, R.VENDOR_ADMIN, R.VENDOR_MANAGER] as const;
const KIOSK = COUNTER_ROLES;
const DOC_READERS = [...VENDOR_ANY, R.ACCOUNTANT, R.TECHNICIAN, ...COUNTER_ROLES] as const;
const issueOpts = { payoutMethod: optText(30), externalReference: optText(120), remarks: optText(1000), cashHandedOver: flag };

export const EXTRA_ACTIONS: Record<string, ActionDef> = {
  /* ---- payout methods, acknowledgment, issues, redemption (business update 2026-12-05) ---- */
  'admin.payoutConfig': { roles: ADMIN_ONLY, schema: empty, readOnly: true, run: (ctx) => payouts.payoutConfig(ctx) },
  'admin.savePayoutMethod': {
    roles: [R.SUPER_ADMIN], schema: loose({ vendorId: id, method: text(30), enabled: flag, validityDays: z.union([z.number(), z.string().max(6), z.null()]).optional(), displayOrder: z.union([z.number(), z.string().max(4)]).optional(), reason: optText(500) }),
    idem: ['vendorId', 'method'], run: (ctx, p) => payouts.savePayoutMethod(ctx, p),
  },
  'admin.saveSettlementMode': {
    roles: [R.SUPER_ADMIN], schema: loose({ vendorId: id, settlementMode: text(20), reason: optText(500) }), idem: ['vendorId', 'settlementMode'],
    run: (ctx, p) => payouts.saveSettlementMode(ctx, p),
  },
  'customer.payoutMethods': { roles: [ROLES.CUSTOMER], schema: loose({ tradeInId: id }), readOnly: true, run: (ctx, p) => payouts.customerPayoutMethods(ctx, p) },
  'customer.confirmReceipt': {
    roles: [ROLES.CUSTOMER], schema: loose({ tradeInId: id, notificationId: optId, confirm: flag }), idem: ['tradeInId'],
    run: (ctx, p) => payouts.confirmReceipt(ctx, p),
  },
  'customer.reportNotReceived': {
    roles: [ROLES.CUSTOMER], schema: loose({ tradeInId: id, notificationId: optId, details: optText(1000) }), idem: ['tradeInId'],
    run: (ctx, p) => payouts.reportNotReceived(ctx, p),
  },
  'customer.document': { roles: [ROLES.CUSTOMER], schema: loose({ tradeInId: id, type: optText(20) }), run: (ctx, p) => orders.customerDocument(ctx, p) },
  'vendor.issuePayout': {
    roles: VENDOR_ANY, schema: loose({ tradeInId: id, notes: optText(500), ...issueOpts }), idem: ['tradeInId'],
    run: async (ctx, p) => (await import('./services/vouchers.js')).issueVoucher(ctx, p),
  },
  'vendor.payoutMethods': {
    roles: VENDOR_ANY, schema: loose({ tradeInId: id }), readOnly: true,
    run: async (ctx, p) => {
      const t = await (await import('../../../packages/auth/src/authz.js')).loadTradeInScoped<payouts.PayoutRow>(ctx, p.tradeInId);
      const enabled = await payouts.enabledMethods(ctx.db, t.vendor_id);
      const { PAYOUT_INFO } = await import('../../../packages/domain/src/payout.js');
      return {
        ok: true, tradeInId: t.id, selected: t.payout_method ?? '', customerName: t.customer_name ?? '', customerPhone: (await import('../../../packages/shared/src/text.js')).formatPhone(t.customer_phone),
        amount: Number(t.final_customer_value ?? 0), branchId: t.branch_id, vendorId: t.vendor_id,
        methods: [...new Set([...(t.payout_method ? [t.payout_method] : []), ...enabled])].map((x) => {
          const i = PAYOUT_INFO[x as keyof typeof PAYOUT_INFO];
          return { method: x, label: i.label, enabled: enabled.includes(x as never), vendorEmployeeOnly: i.vendorEmployeeOnly, verification: i.verification };
        }),
      };
    },
  },
  'payout.issues': { roles: [...VENDOR_ANY, R.ACCOUNTANT], schema: loose({ status: optText(20), vendorId: optId }), readOnly: true, run: (ctx, p) => payouts.listIssues(ctx, p) },
  'payout.resolveIssue': {
    roles: VENDOR_MGMT, schema: loose({ issueId: id, resolution: optText(30), note: optText(1000) }), idem: ['issueId'],
    run: (ctx, p) => payouts.resolveIssue(ctx, p),
  },
  'voucher.verify': { roles: VENDOR_ANY, schema: loose({ token: optText(80), voucherNumber: optText(40) }), readOnly: true, run: (ctx, p) => payouts.verifyVoucher(ctx, p) },
  'voucher.redeem': {
    roles: VENDOR_ANY, schema: loose({ token: optText(80), voucherNumber: optText(40), branchId: optId, transactionReference: optText(120) }),
    idem: ['token', 'voucherNumber'], run: (ctx, p) => payouts.redeemVoucher(ctx, p),
  },

  /* ---- orders management, documents and reports ---- */
  'orders.list': {
    roles: ORDER_READERS, schema: loose({ ...orderFilters, page: limit, pageSize: limit }), readOnly: true, run: (ctx, p) => orders.listOrders(ctx, p),
  },
  'orders.export': {
    roles: ORDER_READERS, schema: loose({ ...orderFilters, ids: z.array(z.string().trim().max(40)).max(5000).optional(), format: optText(8) }),
    run: (ctx, p) => orders.exportOrders(ctx, p),
  },
  // A staff member with no work email registers it once from the portal (then sets a password by email code).
  'staff.addOwnEmail': { roles: ANY_STAFF, schema: loose({ email: text(254) }), run: (ctx, p) => people.addOwnStaffEmail(ctx, p) },
  'docs.get': { roles: DOC_READERS, schema: loose({ type: text(20), id: optId, vendorId: optId, month: optText(7) }), run: (ctx, p) => orders.getDocument(ctx, p) },
  'docs.orders': { roles: ORDER_READERS, schema: loose({ ids: z.array(z.string().trim().max(40)).max(100) }), run: (ctx, p) => orders.getOrderDocuments(ctx, p) },
  'reports.run': { roles: REPORT_READERS, schema: loose({ ...orderFilters, report: optText(40), period: optText(10) }), readOnly: true, run: (ctx, p) => orders.reportRun(ctx, p) },
  'reports.export': {
    roles: REPORT_READERS, schema: loose({ ...orderFilters, report: optText(40), period: optText(10), format: optText(8) }), run: (ctx, p) => orders.reportExport(ctx, p),
  },

  /* ---- user management (Super Admin) ---- */
  'admin.userDeletionCheck': { roles: [R.SUPER_ADMIN], schema: loose({ userId: id }), readOnly: true, run: (ctx, p) => people.userDeletionCheck(ctx, p) },
  'admin.userLifecycle': {
    roles: [R.SUPER_ADMIN], schema: loose({ userId: id, op: text(20), reason: optText(500), confirm: optText(40) }), idem: ['userId', 'op'],
    run: (ctx, p) => people.userLifecycle(ctx, p),
  },
  // The owner sets a staff member's password (typed by the owner in the portal; never stored or logged).
  'admin.setStaffPassword': { roles: USER_MANAGERS, schema: loose({ userId: id, password: z.string().min(1).max(256) }), run: (ctx, p) => staffAuth.adminSetStaffPassword(ctx, p) },

  /* ---- owner approval and partner payment (owner decision 2026-10-10) ---- */
  'admin.approvalQueue': { roles: OWNER_APPROVERS, schema: empty, readOnly: true, run: (ctx) => workflow.approvalQueue(ctx) },
  'admin.approveTradeIn': {
    roles: OWNER_APPROVERS, schema: loose({ tradeInId: id, decision: optText(20), reason: optText(500) }), idem: ['tradeInId', 'decision'],
    run: (ctx, p) => workflow.decideTradeIn(ctx, p),
  },
  'finance.queue': { roles: FINANCE_READERS, schema: loose({ vendorId: optId, limit }), readOnly: true, run: (ctx, p) => workflow.financeQueue(ctx, p) },
  'finance.recordPayment': {
    roles: FINANCE_PAYERS,
    schema: loose({
      vendorId: id, tradeInIds: z.array(z.string().trim().min(1).max(40)).min(1).max(200), paymentReference: text(120),
      paidAt: optText(40), receipt: receiptData, receiptFileName: optText(200), notes: optText(1000),
    }),
    idem: ['vendorId', 'paymentReference'], run: (ctx, p) => workflow.recordPayment(ctx, p),
  },
  'finance.uploadReceipt': {
    roles: FINANCE_PAYERS, schema: loose({ paymentId: id, receipt: receiptData, receiptFileName: optText(200) }), idem: ['paymentId'],
    run: (ctx, p) => workflow.uploadReceipt(ctx, p),
  },
  'finance.viewReceipt': { roles: FINANCE_READERS, schema: loose({ paymentId: id, receiptId: id }), readOnly: true, run: (ctx, p) => workflow.viewReceipt(ctx, p) },
  'vendor.finance': { roles: VENDOR_FINANCE, schema: loose({ limit }), readOnly: true, run: (ctx, p) => workflow.vendorFinance(ctx, p) },
  'vendor.confirmFunds': {
    roles: VENDOR_FINANCE, schema: loose({ paymentId: optId, tradeInId: optId }), idem: ['paymentId', 'tradeInId'],
    run: (ctx, p) => workflow.confirmFunds(ctx, p),
  },
  'vendor.viewReceipt': { roles: VENDOR_FINANCE, schema: loose({ paymentId: id, receiptId: id }), readOnly: true, run: (ctx, p) => workflow.viewReceipt(ctx, p) },

  /* ---- customer / staff self ------------------------------------------- */
  'customer.updateProfile': { roles: [ROLES.CUSTOMER], schema: loose({ fullName: optText(120), email: optText(200) }), run: (ctx, p) => people.updateOwnProfile(ctx, p) },
  'search.global': { roles: ANY_STAFF, schema: loose({ query: optText(100) }), readOnly: true, run: (ctx, p) => misc.globalSearch(ctx, p) },

  /* ---- partner management ---------------------------------------------- */
  'vendor.dashboard': { roles: VENDOR_ANY, schema: empty, readOnly: true, run: (ctx) => reports.vendorDashboard(ctx) },
  'vendor.branches': { roles: VENDOR_MGMT, schema: loose({ vendorId: optId }), readOnly: true, run: (ctx, p) => people.vendorBranches(ctx, p) },
  'vendor.saveBranch': {
    roles: VENDOR_MGMT, schema: loose({ vendorId: optId, branchId: optId, name: optText(120), code: optText(20), address: optText(300), location: optText(300), phone: optText(32), active: flag, displayOrder: z.union([z.number(), z.string().max(6)]).optional(), notes: optText(1000) }),
    run: (ctx, p) => people.vendorSaveBranch(ctx, p),
  },
  'vendor.staff': { roles: VENDOR_MGMT, schema: loose({ status: optText(30), role: optText(30), vendorId: optId, search: optText(100) }), readOnly: true, run: (ctx, p) => people.listStaff(ctx, p) },
  'vendor.saveStaff': { roles: VENDOR_MGMT, schema: staffSchema, idem: ['mode', 'userId', 'phone'], run: (ctx, p) => people.saveStaffByMode(ctx, p) },
  'vendor.reports': { roles: VENDOR_MGMT, schema: reportSchema, readOnly: true, run: (ctx, p) => reports.buildReport(ctx, p) },

  /* ---- administrators: operations -------------------------------------- */
  'admin.dashboard': { roles: ADMIN_ONLY, schema: loose({ vendorId: optId, branchId: optId, status: optText(40), grade: optText(8), brand: optText(80), model: optText(120), from: ymd, to: ymd }), readOnly: true, run: (ctx, p) => reports.platformDashboard(ctx, p) },
  'admin.tradeIn': { roles: ADMIN_ONLY, schema: loose({ tradeInId: id }), readOnly: true, run: (ctx, p) => misc.adminTradeIn(ctx, p) },

  /* ---- partners and branches -------------------------------------------- */
  'admin.vendors': { roles: ADMIN_ONLY, schema: empty, readOnly: true, run: (ctx) => people.adminVendors(ctx) },
  'admin.saveVendor': {
    roles: ADMIN_ONLY, schema: loose({ vendorId: optId, name: optText(120), code: optText(10), logoUrl: optText(500), commissionRate: z.union([z.number(), z.string().max(20)]).optional(), status: optText(20), contactName: optText(120), contactPhone: optText(32), contactEmail: optText(200), settlementTerms: optText(1000), notes: optText(1000) }),
    run: (ctx, p) => people.saveVendor(ctx, p),
  },
  'admin.uploadVendorLogo': { roles: ADMIN_ONLY, schema: loose({ vendorId: id, dataUrl }), run: (ctx, p) => catalog.uploadMedia(ctx, { kind: 'VENDOR', objectId: p.vendorId, dataUrl: p.dataUrl }) },
  'admin.branches': { roles: ADMIN_ONLY, schema: loose({ vendorId: optId }), readOnly: true, run: async (ctx, p) => ({ ok: true, branches: await people.listBranches(ctx, p.vendorId || null) }) },
  'admin.saveBranch': {
    roles: ADMIN_ONLY, schema: loose({ vendorId: id, branchId: optId, name: optText(120), code: optText(20), address: optText(300), location: optText(300), phone: optText(32), active: flag, displayOrder: z.union([z.number(), z.string().max(6)]).optional(), notes: optText(1000) }),
    run: (ctx, p) => people.saveBranch(ctx, p.vendorId, p),
  },
  'admin.commissionRules': { roles: ADMIN_ONLY, schema: loose({ vendorId: optId, includeHistory: flag }), readOnly: true, run: (ctx, p) => pricing.listCommissionRules(ctx, p) },
  'admin.saveCommissionRule': {
    roles: ADMIN_ONLY, schema: loose({ vendorId: id, brandId: optId, categoryId: optId, productId: optId, commissionType: optText(20), commissionValue: money, effectiveFrom: optText(40), effectiveTo: optText(40), notes: optText(500) }),
    run: (ctx, p) => pricing.saveCommissionRule(ctx, p),
  },
  'admin.cancelCommissionRule': { roles: ADMIN_ONLY, schema: loose({ commissionRuleId: id, reason: optText(500) }), run: (ctx, p) => pricing.cancelCommissionRule(ctx, p) },

  /* ---- catalogue ------------------------------------------------------- */
  'admin.brands': { roles: ADMIN_ONLY, schema: empty, readOnly: true, run: (ctx) => catalog.adminBrands(ctx) },
  'admin.saveBrand': {
    roles: ADMIN_ONLY, schema: loose({ brandId: optId, name: optText(120), slug: optText(120), active: flag, displayOrder: z.union([z.number(), z.string().max(6)]).optional(), logoUrl: optText(500), logoDataUrl: dataUrl.optional() }),
    run: async (ctx, p) => {
      const saved = await catalog.saveBrand(ctx, p);
      if (p.logoDataUrl) return catalog.uploadMedia(ctx, { kind: 'BRAND', objectId: saved.brandId, dataUrl: p.logoDataUrl });
      return saved;
    },
  },
  'admin.categories': { roles: ADMIN_ONLY, schema: empty, readOnly: true, run: (ctx) => catalog.adminCategories(ctx) },
  'admin.saveCategory': {
    roles: ADMIN_ONLY, schema: loose({ categoryId: optId, name: optText(120), slug: optText(120), parentCategoryId: z.string().trim().max(64).optional(), description: optText(1000), active: flag, displayOrder: z.union([z.number(), z.string().max(6)]).optional(), imageUrl: optText(500), iconUrl: optText(500) }),
    run: (ctx, p) => catalog.saveCategory(ctx, p),
  },
  'admin.products': { roles: ADMIN_ONLY, schema: loose({ brandId: optId, categoryId: optId, search: optText(100) }), readOnly: true, run: (ctx, p) => catalog.adminProducts(ctx, p) },
  'admin.product': { roles: ADMIN_ONLY, schema: loose({ productId: id }), readOnly: true, run: (ctx, p) => catalog.adminProduct(ctx, p) },
  'admin.saveProduct': {
    roles: ADMIN_ONLY, schema: loose({ productId: optId, brandId: optId, categoryId: z.string().trim().max(64).optional(), model: optText(120), modelCode: optText(60), deviceType: optText(20), releaseYear: z.union([z.number(), z.string().max(6)]).optional(), keywords: optText(500), active: flag, displayOrder: z.union([z.number(), z.string().max(6)]).optional(), notes: optText(1000), imageUrl: optText(500) }),
    run: (ctx, p) => catalog.saveProduct(ctx, p),
  },
  'admin.saveVariant': { roles: ADMIN_ONLY, schema: loose({ variantId: optId, productId: id, storage: optText(20), active: flag, displayOrder: z.union([z.number(), z.string().max(6)]).optional() }), run: (ctx, p) => catalog.saveVariant(ctx, p) },
  'admin.saveColor': { roles: ADMIN_ONLY, schema: loose({ colorId: optId, productId: id, color: optText(60), active: flag, displayOrder: z.union([z.number(), z.string().max(6)]).optional(), imageUrl: optText(500) }), run: (ctx, p) => catalog.saveColor(ctx, p) },
  'admin.uploadMedia': { roles: ADMIN_ONLY, schema: loose({ kind: optText(20), objectId: id, dataUrl }), run: (ctx, p) => catalog.uploadMedia(ctx, p) },

  /* ---- pricing and grading -------------------------------------------- */
  'admin.pricing': { roles: ADMIN_ONLY, schema: loose({ vendorId: optId, brandId: optId, categoryId: optId, productId: optId, search: optText(100), activeOnly: flag, status: optText(20) }), readOnly: true, run: (ctx, p) => pricing.pricingTable(ctx, p) },
  'admin.priceHistory': { roles: ADMIN_ONLY, schema: loose({ variantId: id, vendorId: optId }), readOnly: true, run: (ctx, p) => pricing.priceHistory(ctx, p) },
  'admin.setBasePrice': { roles: ADMIN_ONLY, schema: loose({ variantId: id, basePrice: money, effectiveFrom: optText(40), vendorId: optId, notes: optText(500) }), run: (ctx, p) => pricing.setBasePrice(ctx, p) },
  'admin.retirePrice': { roles: ADMIN_ONLY, schema: loose({ priceId: id, vendorId: optId, mode: optText(20), reason: optText(500) }), run: (ctx, p) => pricing.retireOrCancelPrice(ctx, p) },
  'admin.gradeRules': { roles: ADMIN_ONLY, schema: empty, readOnly: true, run: (ctx) => pricing.gradeRules(ctx) },
  'admin.saveGradeRule': { roles: ADMIN_ONLY, schema: loose({ gradeCode: text(8), gradeName: optText(60), percentage: money, minScore: z.union([z.number(), z.string().max(8)]), order: z.union([z.number(), z.string().max(6)]).optional(), terminal: flag, active: flag }), run: (ctx, p) => pricing.saveGradeRule(ctx, p) },
  'admin.inspectionRules': { roles: ADMIN_ONLY, schema: empty, readOnly: true, run: (ctx) => pricing.inspectionRulesAdmin(ctx, () => insp.listInspectionRules(ctx)) },
  'admin.saveInspectionRule': {
    roles: ADMIN_ONLY, schema: loose({ code: text(40), impact: z.union([z.number(), z.string().max(8)]), group: optText(40), question: optText(300), input: optText(20), good: optText(80), bad: optText(80), blocking: flag, order: z.union([z.number(), z.string().max(6)]).optional(), active: flag, notes: optText(500) }),
    run: (ctx, p) => insp.saveInspectionRule(ctx, p),
  },
  'admin.previewImport': { roles: ADMIN_ONLY, schema: loose({ rows: importRows }), readOnly: true, run: (ctx, p) => catalog.previewImport(ctx, p) },
  'admin.applyImport': { roles: ADMIN_ONLY, schema: loose({ rows: importRows }), run: (ctx, p) => catalog.applyImport(ctx, p) },
  // Excel template upload (base64 .xlsx, at most 2 MB): parsed and previewed; writes nothing.
  'admin.previewImportFile': { roles: ADMIN_ONLY, schema: loose({ file: z.string().max(3_000_000), fileName: optText(200) }), readOnly: true, run: (ctx, p) => catalogFile.previewImportFile(ctx, p) },

  /* ---- people ---------------------------------------------------------- */
  'admin.customers': { roles: ADMIN_ONLY, schema: loose({ status: optText(20), search: optText(100), limit }), readOnly: true, run: (ctx, p) => people.listCustomers(ctx, p) },
  // No codes for customers: an administrator sets a customer's password (forgotten, or registered before passwords).
  'admin.setCustomerPassword': { roles: ADMIN_ONLY, schema: loose({ customerId: id, password: z.string().min(1).max(256) }), run: (ctx, p) => customerAuth.adminSetCustomerPassword(ctx, p) },
  'admin.customer': { roles: ADMIN_ONLY, schema: loose({ customerId: id, status: optText(20), reason: optText(500) }), run: (ctx, p) => people.adminCustomer(ctx, p) },
  'admin.staff': { roles: USER_MANAGERS, schema: loose({ status: optText(30), role: optText(30), vendorId: optId, search: optText(100) }), readOnly: true, run: (ctx, p) => people.listStaff(ctx, p) },
  'admin.approveStaff': {
    roles: ADMIN_ONLY, schema: staffSchema, idem: ['userId'],
    run: (ctx, p) => (String(p.decision ?? '').toUpperCase() === 'REJECT' ? people.rejectStaff(ctx, p) : people.approveStaff(ctx, p)),
  },
  'admin.updateStaff': {
    roles: USER_MANAGERS, schema: staffSchema, idem: ['mode', 'userId', 'phone'],
    run: (ctx, p) => (String(p.mode ?? '').toUpperCase() === 'CREATE' ? people.createStaff(ctx, p) : people.updateStaff(ctx, p)),
  },

  /* ---- reports, audit, settings ---------------------------------------- */
  'admin.reports': { roles: ADMIN_ONLY, schema: reportSchema, readOnly: true, run: (ctx, p) => reports.buildReport(ctx, p) },
  'admin.audit': { roles: ADMIN_ONLY, schema: loose({ vendorId: optId, action: optText(60), actorId: optId, role: optText(30), objectId: optText(64), from: ymd, to: ymd, limit }), readOnly: true, run: (ctx, p) => misc.queryAudit(ctx, p) },
  'admin.settings': {
    roles: ADMIN_ONLY, schema: empty, readOnly: true,
    run: async (ctx) => {
      const ladder = await pricing.gradeRules(ctx);
      const sa = (await ctx.db.query<{ n: number }>(`select count(*)::int as n from public.app_users where role = 'SUPER_ADMIN' and status = 'ACTIVE'`)).rows[0]!.n;
      return {
        ok: true, settings: await people.listSettings(ctx), version: APP_VERSION, versionLabel: APP_VERSION,
        health: {
          environment: ctx.deps.config.APP_ENV.toUpperCase(), devMode: ctx.deps.sms.name === 'test',
          devModeWarning: ctx.deps.sms.name === 'test' ? 'This environment uses the test SMS provider. It is refused in staging and production.' : '',
          smsProvider: ctx.deps.sms.name.toUpperCase(), smsReady: ctx.deps.sms.configured(),
          unpricedVariants: await pricing.countUnpricedVariants(ctx), gradeLadderValid: ladder.valid, activeSuperAdmins: sa,
        },
      };
    },
  },
  // Kiosk Management System, phase 1 (2026-12-17): the kiosk agent's counter work. Placed at the agent's own kiosk.
  'kiosk.context': { roles: KIOSK, schema: empty, readOnly: true, run: (ctx) => kiosk.kioskContext(ctx) },
  'kiosk.findCustomer': { roles: KIOSK, schema: loose({ phone: text(32) }), run: (ctx, p) => kiosk.findCustomer(ctx, p) },
  'kiosk.registerCustomer': { roles: KIOSK, schema: loose({ fullName: text(120), phone: text(32), email: optText(200) }), idem: ['phone'], run: (ctx, p) => kiosk.registerCustomer(ctx, p) },
  // The customer answers no questions: the staff member inspects at the counter (owner decision 2026-12-18).
  'kiosk.submitTradeIn': {
    roles: KIOSK, schema: S.submitTradeIn.omit({ conditionAnswers: true }).partial({ vendorId: true, branchId: true, variantId: true }).extend({ customerId: id,
      manual: loose({ brand: optText(60), model: optText(120), storage: optText(40), color: optText(40), basePrice: z.union([z.number(), z.string().max(20)]).optional() }).optional(),
      idDocument: optText(30), dataConsent: z.boolean().optional() }), idem: ['imei'],
    run: (ctx, p) => kiosk.submitTradeIn(ctx, p),
  },
  'kiosk.inspectionDone': { roles: KIOSK, schema: S.tradeInId, idem: ['tradeInId'], run: (ctx, p) => kiosk.inspectionDone(ctx, p) },
  // The customer agrees at the counter; no owner approval (owner decision 2026-12-17).
  'kiosk.finishTradeIn': {
    roles: KIOSK, idem: ['tradeInId'],
    schema: loose({ tradeInId: id, adjustment: money.optional(), adjustmentReason: optText(500), payoutMethod: optText(30), customerAgreed: z.boolean().optional() }),
    run: (ctx, p) => kiosk.finishTradeIn(ctx, p),
  },
  'kiosk.takeOnline': { roles: KIOSK, schema: loose({ tradeInId: id }), run: (ctx, p) => kiosk.takeOnline(ctx, p) },
  'kiosk.cancelTradeIn': { roles: KIOSK, schema: loose({ tradeInId: id, reason: optText(500) }), idem: ['tradeInId'], run: (ctx, p) => kiosk.cancelAtCounter(ctx, p) },
  // Phase 2 (owner request 2026-12-18): Repair and Screen protection on a configurable catalogue, and the kiosk's store.
  'kiosk.serviceItems': { roles: KIOSK, schema: loose({ service: optText(30), includeInactive: flag }), readOnly: true, run: (ctx, p) => ksvc.kioskServiceItems(ctx, p) },
  'kiosk.saveServiceItem': { roles: [R.STORE_MANAGER], schema: serviceItemSchema, run: (ctx, p) => ksvc.saveServiceItem(ctx, p) },
  'admin.kioskServiceItems': { roles: ADMIN_ONLY, schema: loose({ service: optText(30) }), readOnly: true, run: (ctx, p) => ksvc.adminServiceItems(ctx, p) },
  'admin.saveKioskServiceItem': { roles: ADMIN_ONLY, schema: serviceItemSchema, run: (ctx, p) => ksvc.saveServiceItem(ctx, p) },
  'kiosk.createOrder': {
    roles: KIOSK, idem: ['customerId', 'service'],
    schema: loose({ service: optText(30), customerId: id, device: optText(160), imei: optText(40), notes: optText(1000), remark: optText(1000), paymentMethod: optText(20), paymentReference: optText(60), complaint: optText(2000), stockItemId: optId, productId: optId, replacement: z.boolean().optional(),
      lines: z.array(loose({ itemId: id, quantity: z.union([z.number(), z.string().max(20)]).optional(), price: z.union([z.number(), z.string().max(20)]).optional() })).max(20).optional() }),
    run: (ctx, p) => ksvc.createOrder(ctx, p),
  },
  'kiosk.repairItems': { roles: KIOSK, schema: loose({}), readOnly: true, run: (ctx) => ksvc.repairItems(ctx) },
  'kiosk.diagnoseOrder': {
    roles: KIOSK, schema: loose({ orderId: id, diagnosis: optText(2000), remark: optText(1000),
      lines: z.array(loose({ stockItemId: optId, itemId: optId, quantity: z.union([z.number(), z.string().max(20)]).optional(), amount: z.union([z.number(), z.string().max(20)]).optional() })).max(30).optional() }),
    run: (ctx, p) => ksvc.diagnoseOrder(ctx, p),
  },
  'kiosk.orders': { roles: KIOSK, schema: loose({ service: optText(30) }), readOnly: true, run: (ctx, p) => ksvc.kioskOrders(ctx, p) },
  'kiosk.order': { roles: KIOSK, schema: loose({ orderId: id }), readOnly: true, run: (ctx, p) => ksvc.kioskOrder(ctx, p) },
  'kiosk.updateOrder': {
    roles: KIOSK, idem: ['orderId', 'status'],
    schema: loose({ orderId: id, status: optText(20), note: optText(500), paymentMethod: optText(20), paymentReference: optText(60), finalPrice: z.union([z.number(), z.string().max(20)]).optional() }),
    run: (ctx, p) => ksvc.updateOrder(ctx, p),
  },
  'kiosk.stock': { roles: KIOSK, schema: loose({ section: optText(30) }), readOnly: true, run: (ctx, p) => ksvc.kioskStock(ctx, p) },
  // Stock is changed only from the stock manager's workspace (owner decision 2026-12-19); a kiosk sees its store.
  'admin.kioskStockItems': { roles: STOCK_MANAGERS, schema: loose({ section: optText(30) }), readOnly: true, run: (ctx, p) => ksvc.stockItems(ctx, p) },
  'admin.saveKioskStockItem': { roles: STOCK_MANAGERS, schema: stockItemSchema, run: (ctx, p) => ksvc.saveStockItem(ctx, p) },
  'sales.report': { roles: SALES_READERS, schema: loose(salesQuery), readOnly: true, run: (ctx, p) => salesReports.salesReport(ctx, p) },
  'sales.export': { roles: SALES_READERS, schema: loose(salesQuery), run: (ctx, p) => salesReports.salesExport(ctx, p) },
  'sales.analysis': { roles: ANALYSIS_READERS, schema: loose(salesQuery), readOnly: true, run: (ctx, p) => salesReports.salesAnalysis(ctx, p) },
  'sales.analysisExport': { roles: ANALYSIS_READERS, schema: loose(salesQuery), run: (ctx, p) => salesReports.salesAnalysisExport(ctx, p) },
  'stock.report': { roles: SALES_READERS, schema: loose(stockQuery), readOnly: true, run: (ctx, p) => salesReports.stockReport(ctx, p) },
  'stock.reportExport': { roles: SALES_READERS, schema: loose(stockQuery), run: (ctx, p) => salesReports.stockReportExport(ctx, p) },
  'stock.dashboard': { roles: STOCK_OVERSEERS, schema: empty, readOnly: true, run: (ctx) => ksvc.stockDashboard(ctx) },
  'stock.exportItems': { roles: STOCK_MANAGERS, schema: loose({ section: optText(30), format: optText(4) }), readOnly: true, run: (ctx, p) => sheets.exportItems(ctx, p) },
  'stock.importItems': { roles: STOCK_MANAGERS, schema: loose({ file: z.string().max(3_000_000), fileName: optText(200), section: optText(30), branchId: optId }), run: (ctx, p) => sheets.importItems(ctx, p) },
  'stock.salesSpeed': { roles: STOCK_OVERSEERS, schema: loose({ days: z.union([z.number(), z.string().max(4)]).optional(), branchId: optId, section: optText(30), speed: optText(10), format: optText(4) }), readOnly: true, run: (ctx, p) => sheets.salesSpeed(ctx, p) },
  'stock.stores': { roles: STOCK_OVERSEERS, schema: empty, readOnly: true, run: (ctx) => ksvc.stockStores(ctx) },
  'stock.saveStore': { roles: STOCK_MANAGERS, schema: loose({ branchId: id, name: optText(120), active: z.boolean().optional() }), run: (ctx, p) => ksvc.saveStore(ctx, p) },
  'stock.sections': { roles: STOCK_OVERSEERS, schema: empty, readOnly: true, run: (ctx) => ksvc.stockSections(ctx) },
  'stock.saveSection': { roles: STOCK_MANAGERS, schema: loose({ sectionId: optText(30), name: optText(80), kind: optText(20), posCode: optText(20), posName: optText(80), displayOrder: z.union([z.number(), z.string().max(20)]).optional(), active: z.boolean().optional() }), run: (ctx, p) => ksvc.saveSection(ctx, p) },
  'stock.items': { roles: STOCK_OVERSEERS, schema: loose({ section: optText(30) }), readOnly: true, run: (ctx, p) => ksvc.stockItems(ctx, p) },
  'stock.saveItem': { roles: STOCK_MANAGERS, schema: stockItemSchema, run: (ctx, p) => ksvc.saveStockItem(ctx, p) },
  'stock.bulkItems': { roles: STOCK_MANAGERS, schema: loose({ section: optText(30), branchId: optId, rows: z.array(stockItemSchema.extend({ quantity: z.union([z.number(), z.string().max(20)]).optional() })).min(1).max(500) }), run: (ctx, p) => ksvc.bulkStockItems(ctx, p) },
  'stock.store': { roles: STOCK_OVERSEERS, schema: loose({ branchId: id, section: optText(30) }), readOnly: true, run: (ctx, p) => ksvc.stockStore(ctx, p) },
  'stock.purchase': { roles: STOCK_MANAGERS, schema: loose({ branchId: id, supplier: optText(120), reference: optText(60), note: optText(300), section: optText(30), brandId: optId,
    lines: z.array(loose({ stockItemId: optId, sku: optText(60), name: optText(120), serials: optText(20_000), sellPrice: z.union([z.number(), z.string().max(20)]).optional(), quantity: z.union([z.number(), z.string().max(20)]).optional(), unitCost: z.union([z.number(), z.string().max(20)]).optional() })).min(1).max(1000) }), run: (ctx, p) => ksvc.stockPurchase(ctx, p) },
  'stock.receiptTemplate': { roles: STOCK_MANAGERS, schema: empty, readOnly: true, run: (ctx) => sheets.receiptTemplate(ctx) },
  'stock.readReceipt': { roles: STOCK_MANAGERS, schema: loose({ file: z.string().max(3_000_000), fileName: optText(200) }), readOnly: true, run: (ctx, p) => sheets.readReceipt(ctx, p) },
  'stock.transfer': { roles: STOCK_OVERSEERS, schema: loose({ fromBranchId: id, toBranchId: id, note: optText(300),
    lines: z.array(loose({ stockItemId: id, quantity: z.union([z.number(), z.string().max(20)]).optional() })).min(1).max(300) }), run: (ctx, p) => ksvc.stockTransfer(ctx, p) },
  'stock.count': { roles: STOCK_OVERSEERS, schema: loose({ branchId: id, section: optText(30), note: optText(300), apply: z.boolean().optional(),
    counts: z.array(z.object({ stockItemId: id, counted: z.union([z.number(), z.string().max(20)]) })).max(2000).optional() }), run: (ctx, p) => ksvc.stockCount(ctx, p) },
  'stock.moves': { roles: STOCK_OVERSEERS, schema: loose({ branchId: optId, stockItemId: optId }), readOnly: true, run: (ctx, p) => ksvc.stockMoves(ctx, p) },
  'stock.handovers': { roles: STOCK_MANAGERS, schema: loose({ branchId: id }), readOnly: true, run: (ctx, p) => ksvc.stockHandovers(ctx, p) },
  'stock.handover': { roles: STOCK_MANAGERS, schema: loose({ branchId: id, tradeInIds: z.array(id).min(1).max(500), storekeeper: text(120), note: optText(300) }), run: (ctx, p) => ksvc.stockHandover(ctx, p) },
  'stock.handoverDoc': { roles: STOCK_MANAGERS, schema: loose({ handoverId: id }), readOnly: true, run: (ctx, p) => ksvc.stockHandoverDoc(ctx, p) },
  'stock.purchaseOrders': { roles: STOCK_MANAGERS, schema: loose({ status: optText(20) }), readOnly: true, run: (ctx, p) => ksvc.stockPurchaseOrders(ctx, p) },
  'stock.purchaseOrder': { roles: STOCK_MANAGERS, schema: loose({ poId: id }), readOnly: true, run: (ctx, p) => ksvc.stockPurchaseOrder(ctx, p) },
  'stock.savePurchaseOrder': { roles: STOCK_MANAGERS, schema: loose({ poId: optId, supplier: optText(120), supplierContact: optText(160), branchId: optId, expectedDate: optText(10), note: optText(500), section: optText(30),
    lines: z.array(loose({ stockItemId: optId, sku: optText(60), name: optText(120), sellPrice: z.union([z.number(), z.string().max(20)]).optional(), quantity: z.union([z.number(), z.string().max(20)]).optional(), unitCost: z.union([z.number(), z.string().max(20)]).optional() })).min(1).max(300) }), run: (ctx, p) => ksvc.savePurchaseOrder(ctx, p) },
  'stock.sendPurchaseOrder': { roles: STOCK_MANAGERS, schema: loose({ poId: id }), run: (ctx, p) => ksvc.sendPurchaseOrder(ctx, p) },
  'stock.receivePurchaseOrder': { roles: STOCK_MANAGERS, schema: loose({ poId: id, reference: optText(60), note: optText(300),
    lines: z.array(loose({ stockItemId: id, quantity: z.union([z.number(), z.string().max(20)]).optional() })).min(1).max(300) }), run: (ctx, p) => ksvc.receivePurchaseOrder(ctx, p) },
  'stock.closePurchaseOrder': { roles: STOCK_MANAGERS, schema: loose({ poId: id, reason: optText(300) }), run: (ctx, p) => ksvc.closePurchaseOrder(ctx, p) },
  'kiosk.protectionQuote': { roles: KIOSK, schema: loose({ customerId: optId, imei: optText(40) }), readOnly: true, run: (ctx, p) => ksvc.protectionQuote(ctx, p) },
  'kiosk.stockMoves': { roles: KIOSK, schema: loose({ stockItemId: optId }), readOnly: true, run: (ctx, p) => ksvc.kioskStockMoves(ctx, p) },
  'kiosk.history': { roles: KIOSK, schema: loose({ query: text(40) }), run: (ctx, p) => khist.kioskHistory(ctx, p) },
  'kiosk.tradeIns': { roles: KIOSK, schema: empty, readOnly: true, run: (ctx) => kiosk.kioskTradeIns(ctx) },
  'kiosk.chooseBranch': { roles: [R.STORE_MANAGER], schema: loose({ branchId: id }), run: (ctx, p) => kiosk.chooseBranch(ctx, p) },
  'admin.saveSetting': { roles: [R.SUPER_ADMIN], schema: loose({ key: text(60), value: z.union([z.string().max(2000), z.number(), z.boolean()]).optional() }), run: (ctx, p) => people.saveSetting(ctx, p) },
};
