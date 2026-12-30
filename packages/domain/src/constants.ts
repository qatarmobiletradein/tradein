/**
 * Domain vocabulary, ported VERBATIM from release 3.1 (00_Config.gs,
 * 06_RBAC.gs, 15_Inspections.gs, 21_Admin.gs, 26_Notifications.gs).
 *
 * Nothing here is a new business rule. Where 3.1 kept a value in a sheet
 * (grade percentages, inspection impacts, commission rates, prices) the
 * value lives in the database and only the DEFAULT is repeated here.
 */

export const PLATFORM_NAME = 'Qatar Mobile';
export const PLATFORM_CODE = 'QM';
export const CURRENCY = 'QAR';
export const TIMEZONE = 'Asia/Qatar';
export const COUNTRY_CODE = '+974';
export const APP_VERSION = '4.2.0';

/** Fallback only — "and if no commission rule matches at all?" (CFG.DEFAULT_COMMISSION_RATE). */
export const DEFAULT_COMMISSION_RATE = '0.05';

export const TRADEIN_CONFIG = {
  REQUIRE_IMEI: true,
  REQUIRE_IMEI_LUHN: true,
  REQUIRE_IMEI_MATCH: true,
  REQUIRE_SERIAL: false,
  ALLOW_ZERO_VALUE: true,
  BLOCK_ON_ACTIVATION_LOCK: true,
  ALLOW_CANCEL_AFTER_RECEIPT: false,
  TRACK_WINDOW_DAYS: 30,
} as const;

/* ------------------------------------------------------------------ roles */

export const ROLES = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  QM_ADMIN: 'QM_ADMIN',
  TECHNICIAN: 'TECHNICIAN',
  VENDOR_ADMIN: 'VENDOR_ADMIN',
  VENDOR_MANAGER: 'VENDOR_MANAGER',
  VENDOR_STAFF: 'VENDOR_STAFF',
  /** Finance only: pays partners for voucher-created trade-ins (owner decision 2026-10-10). */
  ACCOUNTANT: 'ACCOUNTANT',
  /**
   * A Qatar Mobile employee at a kiosk inside a partner's store (Kiosk Management System, phase 1, 2026-12-17).
   * Placed at the partner and the branch that hosts the kiosk; works only there. Not a partner role: the
   * partner's own staff never manage kiosk agents.
   */
  KIOSK_AGENT: 'KIOSK_AGENT',
  /**
   * The admin of one kiosk branch (owner decision 2026-12-17): everything a kiosk agent does, plus the branch's
   * kiosk staff (add agents, set their passwords, deactivate), a value adjustment with a reason, and the
   * branch's records. Only that branch; prices and the catalogue stay with Qatar Mobile.
   */
  KIOSK_ADMIN: 'KIOSK_ADMIN',
  /**
   * Qatar Mobile's stock manager (owner decision 2026-12-19): the only role that changes the kiosk stores — buys
   * (new items, or more of an item), transfers between stores, counts, and hands received devices over to Qatar
   * Mobile; manages the stores and their sections. Not placed at a partner or a branch.
   */
  STOCK_MANAGER: 'STOCK_MANAGER',
  /**
   * Manages the counters of every branch (owner decision 2026-12-28, instead of one admin per branch): creates the
   * counter staff and places them at a branch, and does the manager-only work at a counter. Works at the branch they
   * choose (app_users.working_branch_id); never placed at one.
   */
  STORE_MANAGER: 'STORE_MANAGER',
  /**
   * Oversees every branch (owner request 2026-12-30): the stock dashboard, the sales and stock reports with costs, the fast
   * and slow sellers and the movements; transfers stock between stores and counts it. Buys nothing, changes no item, price
   * or user, and does not work at a counter. Not placed at a branch.
   */
  SUPERVISOR: 'SUPERVISOR',
  CUSTOMER: 'CUSTOMER',
} as const;
export type Role = (typeof ROLES)[keyof typeof ROLES];
export type StaffRole = Exclude<Role, 'CUSTOMER'>;

export const PLATFORM_ROLES: readonly Role[] = [ROLES.SUPER_ADMIN, ROLES.QM_ADMIN, ROLES.TECHNICIAN, ROLES.ACCOUNTANT, ROLES.STOCK_MANAGER, ROLES.SUPERVISOR];
/** Who manages the kiosk stores (items, purchases, handovers): the stock manager, and the platform owner. */
export const STOCK_MANAGERS: readonly Role[] = [ROLES.STOCK_MANAGER, ROLES.SUPER_ADMIN];
/** Who sees every store, transfers between them and counts them: those, and the supervisor. */
export const STOCK_OVERSEERS: readonly Role[] = [...STOCK_MANAGERS, ROLES.SUPERVISOR];
export const VENDOR_ROLES: readonly Role[] = [ROLES.VENDOR_ADMIN, ROLES.VENDOR_MANAGER, ROLES.VENDOR_STAFF];
/** Qatar Mobile staff placed at a kiosk: they carry the host partner and branch, and only platform admins manage them. */
export const KIOSK_ROLES: readonly Role[] = [ROLES.KIOSK_AGENT, ROLES.KIOSK_ADMIN];
/** Who works at a counter: the staff placed there, and the store manager at the branch they chose. */
export const COUNTER_ROLES: readonly Role[] = [...KIOSK_ROLES, ROLES.STORE_MANAGER];
/** Manage the counter staff of every branch, and nobody else (owner decision 2026-12-28). */
export const COUNTER_STAFF_MANAGERS: readonly Role[] = [ROLES.STORE_MANAGER, ROLES.STOCK_MANAGER];
/** Who opens User management. */
export const USER_MANAGERS: readonly Role[] = [ROLES.SUPER_ADMIN, ROLES.QM_ADMIN, ...COUNTER_STAFF_MANAGERS];
export const ASSIGNABLE_ROLES: readonly StaffRole[] = [
  ROLES.SUPER_ADMIN, ROLES.QM_ADMIN, ROLES.TECHNICIAN, ROLES.ACCOUNTANT,
  ROLES.VENDOR_ADMIN, ROLES.VENDOR_MANAGER, ROLES.VENDOR_STAFF, ROLES.KIOSK_AGENT, ROLES.KIOSK_ADMIN, ROLES.STOCK_MANAGER, ROLES.STORE_MANAGER, ROLES.SUPERVISOR,
];

/** Role groups used by the 3.1 action registry (06_RBAC.gs). The accountant is in none of them. */
export const ANY_STAFF: readonly Role[] = [ROLES.SUPER_ADMIN, ROLES.QM_ADMIN, ROLES.TECHNICIAN,
  ROLES.VENDOR_ADMIN, ROLES.VENDOR_MANAGER, ROLES.VENDOR_STAFF];
export const ADMIN_ONLY: readonly Role[] = [ROLES.SUPER_ADMIN, ROLES.QM_ADMIN];
export const VENDOR_MGMT: readonly Role[] = [ROLES.SUPER_ADMIN, ROLES.QM_ADMIN, ROLES.VENDOR_ADMIN, ROLES.VENDOR_MANAGER];
export const VENDOR_ANY: readonly Role[] = [ROLES.SUPER_ADMIN, ROLES.QM_ADMIN, ROLES.VENDOR_ADMIN,
  ROLES.VENDOR_MANAGER, ROLES.VENDOR_STAFF];
export const TECH_ANY: readonly Role[] = [ROLES.TECHNICIAN, ROLES.QM_ADMIN, ROLES.SUPER_ADMIN];
export const STAFF_MANAGER_ROLES: readonly Role[] = [ROLES.SUPER_ADMIN, ROLES.QM_ADMIN,
  ROLES.VENDOR_ADMIN, ROLES.VENDOR_MANAGER, ...COUNTER_STAFF_MANAGERS];

/** The owner's approval of an evaluated trade-in (before the customer sees the offer). */
export const OWNER_APPROVERS: readonly Role[] = [ROLES.SUPER_ADMIN, ROLES.QM_ADMIN];
/** Paying a partner and uploading the receipt. */
export const FINANCE_PAYERS: readonly Role[] = [ROLES.ACCOUNTANT, ROLES.SUPER_ADMIN];
/** Reading the finance queues (oversight for the admins). */
export const FINANCE_READERS: readonly Role[] = [ROLES.ACCOUNTANT, ROLES.SUPER_ADMIN, ROLES.QM_ADMIN];
/** Confirming that a payment arrived: partner-level only. */
export const VENDOR_FINANCE: readonly Role[] = [ROLES.VENDOR_ADMIN];

/** WHO MAY GRANT WHAT (00_Config.gs ROLE_GRANTS). KIOSK_ADMIN is retired: nobody grants it (2026-12-28). */
export const ROLE_GRANTS: Record<Role, readonly StaffRole[]> = {
  SUPER_ADMIN: [ROLES.SUPER_ADMIN, ROLES.QM_ADMIN, ROLES.TECHNICIAN, ROLES.ACCOUNTANT,
    ROLES.VENDOR_ADMIN, ROLES.VENDOR_MANAGER, ROLES.VENDOR_STAFF, ROLES.KIOSK_AGENT, ROLES.STOCK_MANAGER, ROLES.STORE_MANAGER, ROLES.SUPERVISOR],
  QM_ADMIN: [ROLES.QM_ADMIN, ROLES.TECHNICIAN, ROLES.VENDOR_ADMIN, ROLES.VENDOR_MANAGER, ROLES.VENDOR_STAFF, ROLES.KIOSK_AGENT, ROLES.STORE_MANAGER, ROLES.SUPERVISOR],
  ACCOUNTANT: [],
  VENDOR_ADMIN: [ROLES.VENDOR_MANAGER, ROLES.VENDOR_STAFF],
  VENDOR_MANAGER: [ROLES.VENDOR_STAFF],
  VENDOR_STAFF: [],
  TECHNICIAN: [],
  KIOSK_AGENT: [],
  KIOSK_ADMIN: [],
  STOCK_MANAGER: [ROLES.KIOSK_AGENT],
  STORE_MANAGER: [ROLES.KIOSK_AGENT],
  SUPERVISOR: [],
  CUSTOMER: [],
};

export const ROLE_LABELS: Record<Role, string> = {
  SUPER_ADMIN: 'Platform owner',
  QM_ADMIN: 'Qatar Mobile admin',
  TECHNICIAN: 'Technician',
  VENDOR_ADMIN: 'Vendor admin',
  VENDOR_MANAGER: 'Vendor manager',
  VENDOR_STAFF: 'Vendor staff',
  ACCOUNTANT: 'Accountant',
  KIOSK_AGENT: 'Staff',
  KIOSK_ADMIN: 'Branch admin',
  STOCK_MANAGER: 'Stock manager',
  STORE_MANAGER: 'Store manager',
  SUPERVISOR: 'Supervisor',
  CUSTOMER: 'Customer',
};

export const ROLE_HOME: Record<Role, string> = {
  SUPER_ADMIN: 'admin', QM_ADMIN: 'admin', TECHNICIAN: 'technician',
  VENDOR_ADMIN: 'vendor', VENDOR_MANAGER: 'vendor', VENDOR_STAFF: 'vendor', ACCOUNTANT: 'finance', KIOSK_AGENT: 'kiosk', KIOSK_ADMIN: 'kiosk', STOCK_MANAGER: 'stock', STORE_MANAGER: 'kiosk', SUPERVISOR: 'stock', CUSTOMER: 'customer',
};

export const USER_STATUS = {
  PENDING: 'PENDING_APPROVAL', ACTIVE: 'ACTIVE', DISABLED: 'DISABLED', REJECTED: 'REJECTED',
} as const;
export const ENTITY_STATUS = { ACTIVE: 'ACTIVE', INACTIVE: 'INACTIVE' } as const;

/* -------------------------------------------------------------- trade-in */

export const STATUS = {
  DRAFT: 'DRAFT',
  PENDING_TECHNICIAN: 'PENDING_TECHNICIAN',
  INSPECTION_IN_PROGRESS: 'INSPECTION_IN_PROGRESS',
  INSPECTION_COMPLETED: 'INSPECTION_COMPLETED',
  /** Evaluated and priced; waiting for the owner/admin ("EVALUATED -> AWAITING_OWNER_APPROVAL"). */
  AWAITING_OWNER_APPROVAL: 'AWAITING_OWNER_APPROVAL',
  /** Reached only through the owner's approval ("OWNER_APPROVED"): the offer is released to the customer. */
  FINAL_OFFER_READY: 'FINAL_OFFER_READY',
  CUSTOMER_ACCEPTED: 'CUSTOMER_ACCEPTED',
  CUSTOMER_DECLINED: 'CUSTOMER_DECLINED',
  DEVICE_RECEIVED: 'DEVICE_RECEIVED',
  AWAITING_VOUCHER: 'AWAITING_VOUCHER',
  VOUCHER_ISSUED: 'VOUCHER_ISSUED',
  /** The voucher exists ("VOUCHER_CREATED"): customer and technician side complete; awaiting the vendor payment. */
  READY_FOR_COLLECTION: 'READY_FOR_COLLECTION',
  COLLECTED: 'COLLECTED',
  SETTLED: 'SETTLED',
  /** The accountant paid the partner and uploaded the receipt. */
  PAYMENT_SENT: 'PAYMENT_SENT',
  /** The partner confirmed the money arrived (moves straight on to CLOSED). */
  VENDOR_CONFIRMED: 'VENDOR_CONFIRMED',
  CLOSED: 'CLOSED',
  RETURN_PENDING: 'RETURN_PENDING',
  DEVICE_RETURNED: 'DEVICE_RETURNED',
  CANCELLED: 'CANCELLED',
} as const;
export type TradeInStatus = (typeof STATUS)[keyof typeof STATUS];

/** Legal transitions (TRADEIN_FLOW). Mirrored by public.trade_in_transitions. */
export const TRADEIN_FLOW: Record<TradeInStatus, readonly TradeInStatus[]> = {
  DRAFT: ['PENDING_TECHNICIAN', 'CANCELLED'],
  PENDING_TECHNICIAN: ['INSPECTION_IN_PROGRESS', 'CANCELLED'],
  INSPECTION_IN_PROGRESS: ['INSPECTION_COMPLETED', 'CANCELLED'],
  INSPECTION_COMPLETED: ['AWAITING_OWNER_APPROVAL', 'INSPECTION_IN_PROGRESS', 'CANCELLED'],
  AWAITING_OWNER_APPROVAL: ['FINAL_OFFER_READY', 'INSPECTION_IN_PROGRESS', 'CANCELLED'],
  FINAL_OFFER_READY: ['CUSTOMER_ACCEPTED', 'CUSTOMER_DECLINED', 'INSPECTION_IN_PROGRESS'],
  CUSTOMER_ACCEPTED: ['DEVICE_RECEIVED', 'CANCELLED'],
  CUSTOMER_DECLINED: ['CLOSED'],
  DEVICE_RECEIVED: ['AWAITING_VOUCHER', 'VOUCHER_ISSUED', 'RETURN_PENDING'],
  AWAITING_VOUCHER: ['VOUCHER_ISSUED', 'RETURN_PENDING'],
  VOUCHER_ISSUED: ['READY_FOR_COLLECTION', 'AWAITING_VOUCHER'],
  // CLOSED: an internal vendor (Qatar Mobile) once the customer confirmed receipt (2026-12-05; the database checks it).
  READY_FOR_COLLECTION: ['PAYMENT_SENT', 'COLLECTED', 'AWAITING_VOUCHER', 'CLOSED'],
  COLLECTED: ['SETTLED'],
  SETTLED: ['CLOSED'],
  PAYMENT_SENT: ['VENDOR_CONFIRMED'],
  VENDOR_CONFIRMED: ['CLOSED'],
  RETURN_PENDING: ['DEVICE_RETURNED'],
  DEVICE_RETURNED: ['CANCELLED'],
  CLOSED: [],
  CANCELLED: [],
};

export const CUSTOMER_STATUS_TEXT: Record<TradeInStatus, { label: string; detail: string }> = {
  DRAFT: { label: 'Not submitted', detail: 'This request was never completed.' },
  PENDING_TECHNICIAN: { label: 'Waiting for inspection', detail: 'Our inspection team will contact you. You can bring your device to the shop.' },
  INSPECTION_IN_PROGRESS: { label: 'Your device is being inspected', detail: 'A technician is checking your device now.' },
  INSPECTION_COMPLETED: { label: 'Inspection finished', detail: 'We are preparing your final offer.' },
  AWAITING_OWNER_APPROVAL: { label: 'Inspection finished', detail: 'We are confirming your final offer. You will be told as soon as it is ready.' },
  FINAL_OFFER_READY: { label: 'Your final offer is ready', detail: 'Review it and accept or decline.' },
  CUSTOMER_ACCEPTED: { label: 'Offer accepted', detail: 'Hand your device over at the shop to receive your trade-in value.' },
  CUSTOMER_DECLINED: { label: 'Offer declined', detail: 'Your device stays with you.' },
  DEVICE_RECEIVED: { label: 'Device received', detail: 'We have your device. Your trade-in value is being prepared.' },
  AWAITING_VOUCHER: { label: 'Preparing your trade-in value', detail: 'Your trade-in value is being prepared at the shop.' },
  VOUCHER_ISSUED: { label: 'Completed', detail: 'Your trade-in value has been issued and your trade-in is complete.' },
  READY_FOR_COLLECTION: { label: 'Completed', detail: 'Your trade-in value has been issued and your trade-in is complete.' },
  COLLECTED: { label: 'Completed', detail: 'Everything is done.' },
  SETTLED: { label: 'Completed', detail: 'Everything is done.' },
  PAYMENT_SENT: { label: 'Completed', detail: 'Your trade-in value has been issued and your trade-in is complete.' },
  VENDOR_CONFIRMED: { label: 'Completed', detail: 'Your trade-in value has been issued and your trade-in is complete.' },
  CLOSED: { label: 'Completed', detail: 'Everything is done.' },
  RETURN_PENDING: { label: 'Device being returned', detail: 'Collect your device from the shop.' },
  DEVICE_RETURNED: { label: 'Device returned', detail: 'You have your device back.' },
  CANCELLED: { label: 'Cancelled', detail: 'This trade-in was cancelled.' },
};

export const CUSTOMER_TIMELINE = [
  { key: 'submitted', label: 'Request submitted' },
  { key: 'estimate', label: 'Estimated value received' },
  { key: 'inspection', label: 'Device inspection' },
  { key: 'offer', label: 'Final offer' },
  { key: 'accepted', label: 'Offer accepted' },
  { key: 'received', label: 'Device handed over' },
  { key: 'voucher', label: 'Voucher issued' },
  { key: 'completed', label: 'Completed' },
] as const;

export const CUSTOMER_TIMELINE_STEP: Record<TradeInStatus, number> = {
  DRAFT: 0, PENDING_TECHNICIAN: 2, INSPECTION_IN_PROGRESS: 2, INSPECTION_COMPLETED: 3, AWAITING_OWNER_APPROVAL: 3,
  FINAL_OFFER_READY: 3, CUSTOMER_ACCEPTED: 5, DEVICE_RECEIVED: 6, AWAITING_VOUCHER: 6,
  // From the voucher on, the customer's side is complete (owner decision 2026-10-10).
  VOUCHER_ISSUED: 8, READY_FOR_COLLECTION: 8, COLLECTED: 8, SETTLED: 8, PAYMENT_SENT: 8, VENDOR_CONFIRMED: 8, CLOSED: 8,
  CUSTOMER_DECLINED: -1, RETURN_PENDING: -1, DEVICE_RETURNED: -1, CANCELLED: -1,
};

export const CUSTODY_STATUSES: readonly TradeInStatus[] = [
  'DEVICE_RECEIVED', 'AWAITING_VOUCHER', 'VOUCHER_ISSUED', 'READY_FOR_COLLECTION',
  'COLLECTED', 'SETTLED', 'PAYMENT_SENT', 'VENDOR_CONFIRMED', 'CLOSED', 'RETURN_PENDING',
];

export const BILLABLE_STATUSES: readonly TradeInStatus[] = [
  'CUSTOMER_ACCEPTED', 'DEVICE_RECEIVED', 'AWAITING_VOUCHER', 'VOUCHER_ISSUED',
  'READY_FOR_COLLECTION', 'COLLECTED', 'SETTLED', 'PAYMENT_SENT', 'VENDOR_CONFIRMED', 'CLOSED',
];

/** The customer may see the final figure only once the owner released it (or later). */
export const OFFER_RELEASED_STATUSES: readonly TradeInStatus[] = [
  'FINAL_OFFER_READY', 'CUSTOMER_ACCEPTED', 'CUSTOMER_DECLINED', 'DEVICE_RECEIVED', 'AWAITING_VOUCHER', 'VOUCHER_ISSUED',
  'READY_FOR_COLLECTION', 'COLLECTED', 'SETTLED', 'PAYMENT_SENT', 'VENDOR_CONFIRMED', 'CLOSED', 'RETURN_PENDING', 'DEVICE_RETURNED',
];

/** After the voucher: the customer and the technician are done; only the partner payment remains. */
export const VOUCHER_DONE_STATUSES: readonly TradeInStatus[] = [
  'READY_FOR_COLLECTION', 'COLLECTED', 'SETTLED', 'PAYMENT_SENT', 'VENDOR_CONFIRMED', 'CLOSED',
];

/** Finance labels the partner and the accountant see. */
export const FINANCE_STATUS_LABEL: Partial<Record<TradeInStatus, string>> = {
  READY_FOR_COLLECTION: 'Awaiting payment', PAYMENT_SENT: 'Paid — confirm receipt',
  VENDOR_CONFIRMED: 'Payment confirmed', CLOSED: 'Completed',
};

/** Statuses after which a device no longer blocks another trade-in of the same IMEI. */
export const IMEI_FREE_STATUSES: readonly TradeInStatus[] = ['CANCELLED', 'CLOSED', 'CUSTOMER_DECLINED'];

/** Money may still be corrected (14_TradeIns.gs CORRECTABLE_STATUSES). */
export const CORRECTABLE_STATUSES: readonly TradeInStatus[] = [
  'INSPECTION_COMPLETED', 'AWAITING_OWNER_APPROVAL', 'FINAL_OFFER_READY', 'CUSTOMER_ACCEPTED', 'DEVICE_RECEIVED', 'AWAITING_VOUCHER',
];

export const SETTLEABLE_STATUSES: readonly TradeInStatus[] = ['COLLECTED'];

export const VOUCHER_STATUS = { ISSUED: 'ISSUED', VOIDED: 'VOIDED' } as const;

export const COLLECTION_STATUS = {
  DRAFT: 'DRAFT',
  READY_FOR_COLLECTION: 'READY_FOR_COLLECTION',
  PARTIALLY_COLLECTED: 'PARTIALLY_COLLECTED',
  COLLECTED: 'COLLECTED',
  COLLECTION_EXCEPTION: 'COLLECTION_EXCEPTION',
  CANCELLED: 'CANCELLED',
  CLOSED: 'CLOSED',
} as const;
export const COLLECTION_OPEN_STATUSES = ['DRAFT', 'READY_FOR_COLLECTION', 'PARTIALLY_COLLECTED', 'COLLECTION_EXCEPTION'];

export const COLLECTION_ITEM_STATUS = {
  PENDING: 'PENDING', COLLECTED: 'COLLECTED', MISSING: 'MISSING', REJECTED: 'REJECTED', EXCEPTION: 'EXCEPTION',
} as const;
export type CollectionItemStatus = (typeof COLLECTION_ITEM_STATUS)[keyof typeof COLLECTION_ITEM_STATUS];

export const SETTLEMENT_STATUS = {
  DRAFT: 'DRAFT', SUBMITTED: 'SUBMITTED', APPROVED: 'APPROVED', PAID: 'PAID', CLOSED: 'CLOSED', CANCELLED: 'CANCELLED',
} as const;
export type SettlementStatus = (typeof SETTLEMENT_STATUS)[keyof typeof SETTLEMENT_STATUS];

export const SETTLEMENT_STATUS_LABEL: Record<SettlementStatus, string> = {
  DRAFT: 'Draft', SUBMITTED: 'Pending approval', APPROVED: 'Approved', PAID: 'Paid', CLOSED: 'Closed', CANCELLED: 'Cancelled',
};
export const SETTLEMENT_FLOW: Record<SettlementStatus, readonly SettlementStatus[]> = {
  DRAFT: ['SUBMITTED', 'CANCELLED'],
  SUBMITTED: ['APPROVED', 'DRAFT'],
  APPROVED: ['PAID'],
  PAID: ['CLOSED'],
  CLOSED: [],
  CANCELLED: [],
};
export const SETTLEMENT_LOCKED: readonly SettlementStatus[] = ['APPROVED', 'PAID', 'CLOSED'];
export const SETTLEMENT_IMMUTABLE: readonly SettlementStatus[] = ['PAID', 'CLOSED'];

/**
 * PERCENTAGE          fee = value x rate              (1500 at 5% -> 75, invoice 1575)
 * FIXED               fee = the stored amount
 * INVOICE_PERCENTAGE  invoice = value / (1 - rate)    (1500 at 5% -> invoice 1578.95, fee 78.95): the partner's
 *                     fee is that share of the INVOICE (owner decision 2026-10-10, Carrefour -> QM invoices).
 */
export const COMMISSION_TYPE = { PERCENTAGE: 'PERCENTAGE', FIXED: 'FIXED', INVOICE_PERCENTAGE: 'INVOICE_PERCENTAGE' } as const;
export type CommissionType = (typeof COMMISSION_TYPE)[keyof typeof COMMISSION_TYPE];
export const PRICE_SOURCE = { VENDOR: 'VENDOR_OVERRIDE', MASTER: 'MASTER', NONE: 'NONE' } as const;

/* ------------------------------------------------------------- grading */

export const INPUT_TYPE = { SWITCH: 'SWITCH', PERCENTAGE: 'PERCENTAGE', LOCK: 'LOCK' } as const;

export const INSPECTION_GROUPS = ['Identity', 'Display', 'Body', 'Functions', 'Battery'] as const;

export const BATTERY_BANDS = [
  { minHealth: 90, fraction: 0.0, label: 'As new' },
  { minHealth: 85, fraction: 0.25, label: 'Good' },
  { minHealth: 80, fraction: 0.5, label: 'Fair' },
  { minHealth: 70, fraction: 0.75, label: 'Worn' },
  { minHealth: 0, fraction: 1.0, label: 'Needs replacing' },
] as const;

export const INSPECTION_BLOCKS: Record<string, string> = {
  ACTIVATION_LOCK: 'The activation lock is still on, so the device cannot be resold.',
  IMEI_MISMATCH: 'The IMEI does not match the device the customer registered.',
};

export const CUSTOMER_BATTERY_PROXY = { GOOD: 95, AVERAGE: 82, POOR: 65 } as const;

export const ASSUMED_GOOD_CODES = ['BACK_GLASS', 'SPEAKER_WORKS', 'MIC_WORKS', 'BUTTONS_WORK', 'WIFI_WORKS', 'BLUETOOTH_WORKS'];

export interface QuestionOption {
  value: string;
  label: string;
  sub?: string;
  note?: string;
  rules?: Record<string, boolean>;
  battery?: number;
}
export interface CustomerQuestion {
  key: string;
  group: string;
  question: string;
  help?: string;
  options: QuestionOption[];
  /** Device types the question is asked for (undefined = every type). */
  deviceTypes?: string[];
  /** The answer recorded when the question does not apply to the device type. */
  naDefault?: string;
}

export const CUSTOMER_QUESTIONS: CustomerQuestion[] = [
  {
    key: 'POWER', group: 'Device', question: 'Does the device turn on?',
    help: 'Press and hold the power button. If it will not start even on a charger, choose the second option.',
    options: [
      { value: 'ON', label: 'Turns on', rules: { DEVICE_POWERS_ON: true } },
      { value: 'OFF', label: 'Does not turn on', rules: { DEVICE_POWERS_ON: false },
        note: 'A device that will not start is still worth something, but a lot less.' },
    ],
  },
  {
    key: 'SCREEN', group: 'Screen', question: 'How is the screen?',
    help: 'Look at it switched off as well as on — hairline cracks hide against a bright display.',
    deviceTypes: ['SMARTPHONE', 'TABLET', 'WATCH', 'LAPTOP'], naDefault: 'PERFECT',
    options: [
      { value: 'PERFECT', label: 'Perfect', sub: 'No marks at all',
        rules: { SCREEN_WORKS: true, SCREEN_CRACK: true, SCREEN_SCRATCH: true } },
      { value: 'SCRATCHED', label: 'Minor scratches', sub: 'Visible marks, glass intact',
        rules: { SCREEN_WORKS: true, SCREEN_CRACK: true, SCREEN_SCRATCH: false } },
      { value: 'CRACKED', label: 'Cracked', sub: 'The glass is broken',
        rules: { SCREEN_WORKS: true, SCREEN_CRACK: false, SCREEN_SCRATCH: false } },
      { value: 'DEAD', label: 'Not working', sub: 'Black, flickering, or dead spots',
        rules: { SCREEN_WORKS: false, SCREEN_CRACK: false, SCREEN_SCRATCH: false } },
    ],
  },
  {
    key: 'BODY', group: 'Body', question: 'How is the body and frame?', help: 'The sides, the back and the corners.',
    options: [
      { value: 'EXCELLENT', label: 'Excellent', sub: 'Looks almost new',
        rules: { BODY_INTACT: true, BODY_SCRATCH: true, BODY_DENT: true } },
      { value: 'SCRATCHED', label: 'Minor scratches', sub: 'Light wear from normal use',
        rules: { BODY_INTACT: true, BODY_SCRATCH: false, BODY_DENT: true } },
      { value: 'DENTED', label: 'Heavy scratches or dents', sub: 'Clear damage to the frame',
        rules: { BODY_INTACT: true, BODY_SCRATCH: false, BODY_DENT: false } },
      { value: 'DAMAGED', label: 'Damaged', sub: 'Bent, split, or badly broken',
        rules: { BODY_INTACT: false, BODY_SCRATCH: false, BODY_DENT: false } },
    ],
  },
  {
    key: 'CAMERA', group: 'Camera', question: 'Do the cameras work?',
    help: 'Try the front and the back camera, and check the lens glass is not cracked.',
    deviceTypes: ['SMARTPHONE', 'TABLET', 'LAPTOP'], naDefault: 'OK',
    options: [
      { value: 'OK', label: 'Working', rules: { CAMERA_WORKS: true } },
      { value: 'ISSUE', label: 'Has an issue', rules: { CAMERA_WORKS: false } },
    ],
  },
  {
    key: 'CHARGING', group: 'Charging', question: 'Does it charge normally?', help: 'Plug it in with a cable you know is good.',
    deviceTypes: ['SMARTPHONE', 'TABLET', 'WATCH', 'LAPTOP', 'AUDIO'], naDefault: 'OK',
    options: [
      { value: 'OK', label: 'Working', rules: { CHARGING_WORKS: true } },
      { value: 'ISSUE', label: 'Has an issue', rules: { CHARGING_WORKS: false } },
    ],
  },
  {
    key: 'BIOMETRIC', group: 'Face ID / Touch ID', question: 'Does Face ID or the fingerprint reader work?',
    help: 'If your device has neither, choose the last option.',
    deviceTypes: ['SMARTPHONE', 'TABLET', 'LAPTOP'], naDefault: 'NA',
    options: [
      { value: 'OK', label: 'Working', rules: { BIOMETRIC_WORKS: true } },
      { value: 'NO', label: 'Not working', rules: { BIOMETRIC_WORKS: false } },
      { value: 'NA', label: 'Not applicable', sub: 'My device does not have it', rules: { BIOMETRIC_WORKS: true } },
    ],
  },
  {
    key: 'BATTERY', group: 'Battery', question: 'How is the battery?', help: 'On an iPhone: Settings > Battery > Battery Health.',
    deviceTypes: ['SMARTPHONE', 'TABLET', 'WATCH', 'LAPTOP'], naDefault: 'GOOD',
    options: [
      { value: 'GOOD', label: 'Good', sub: 'Lasts a full day', battery: CUSTOMER_BATTERY_PROXY.GOOD },
      { value: 'AVERAGE', label: 'Average', sub: 'Needs a top-up during the day', battery: CUSTOMER_BATTERY_PROXY.AVERAGE },
      { value: 'POOR', label: 'Poor', sub: 'Drains quickly or needs replacing', battery: CUSTOMER_BATTERY_PROXY.POOR },
    ],
  },
  {
    key: 'ACTIVATION_LOCK', group: 'Activation lock', question: 'Can you remove Find My / the activation lock?',
    help: "We cannot resell a device that is still signed in to somebody else's account. " +
          'You can remove it at the shop — you only need to be able to.',
    options: [
      { value: 'YES', label: 'Yes, I can remove it', rules: { ACTIVATION_LOCK: true, ACCOUNT_REMOVED: true } },
      { value: 'NO', label: 'No, I cannot', sub: 'We are not able to accept the device', rules: { ACTIVATION_LOCK: false, ACCOUNT_REMOVED: false } },
    ],
  },
];

export const PHOTO_CATEGORIES = [
  { key: 'FRONT', label: 'Front', required: true },
  { key: 'BACK', label: 'Back', required: true },
  { key: 'SCREEN', label: 'Screen on', required: true },
  { key: 'IMEI', label: 'IMEI label', required: true },
  { key: 'DAMAGE', label: 'Damage', required: false },
  { key: 'ACCESSORIES', label: 'Accessories', required: false },
  { key: 'OTHER', label: 'Other', required: false },
] as const;

export const DEVICE_TYPES = [
  { value: 'SMARTPHONE', label: 'Smartphone' },
  { value: 'TABLET', label: 'Tablet' },
  { value: 'WATCH', label: 'Smartwatch' },
  { value: 'LAPTOP', label: 'Laptop' },
  { value: 'AUDIO', label: 'Earbuds or headphones' },
  { value: 'OTHER', label: 'Other' },
] as const;

export const EDITABLE_SETTINGS = [
  { key: 'platform.contactPhone', type: 'STRING', section: 'GENERAL', label: 'Support phone number' },
  { key: 'platform.contactEmail', type: 'STRING', section: 'GENERAL', label: 'Support email' },
  { key: 'customer.termsUrl', type: 'STRING', section: 'GENERAL', label: 'Terms and conditions link' },
  { key: 'customer.estimateNote', type: 'STRING', section: 'CUSTOMER', label: 'Wording shown under an estimate' },
  { key: 'tradein.trackWindowDays', type: 'NUMBER', section: 'OPERATIONS', label: 'Days a trade-in stays visible to the customer' },
  { key: 'collections.reminderDays', type: 'NUMBER', section: 'OPERATIONS', label: 'Warn when devices wait this many days for collection' },
] as const;

export const DEFAULT_ESTIMATE_NOTE =
  'The estimated value is based on the information you provided. The final ' +
  'trade-in value will be confirmed after physical inspection of your device.';

/* ---------------------------------------------------------------- media */

export const MEDIA = {
  MAX_IMAGE_BYTES: 2 * 1024 * 1024,
  MAX_PHOTO_BYTES: 4 * 1024 * 1024,
  MAX_RECEIPT_BYTES: 5 * 1024 * 1024,
  RECEIPT_BUCKET: 'payment-receipts',
  PUBLIC_BUCKET: 'catalog-media',
  PRIVATE_BUCKET: 'inspection-photos',
} as const;

/* ---------------------------------------------------------------- audit */

export const ACTIONS = {
  OTP_SENT: 'OTP_SENT', OTP_RATE_LIMITED: 'OTP_RATE_LIMITED', OTP_SEND_FAILED: 'OTP_SEND_FAILED',
  SMS_UNAVAILABLE: 'SMS_UNAVAILABLE_FAIL_CLOSED',
  LOGIN: 'LOGIN', LOGOUT: 'LOGOUT', SESSION_REJECTED: 'SESSION_REJECTED',
  CUSTOMER_LOGIN_FAILED: 'CUSTOMER_LOGIN_FAILED', CUSTOMER_LOGIN_PAUSED: 'CUSTOMER_LOGIN_PAUSED', CUSTOMER_PASSWORD_SET: 'CUSTOMER_PASSWORD_SET',
  TERMS_ACCEPTED: 'TERMS_ACCEPTED',
  STAFF_EMAIL_ADDED: 'STAFF_EMAIL_ADDED',
  OTP_FAILED: 'OTP_FAILED', OTP_LOCKED_OUT: 'OTP_LOCKED_OUT',
  STAFF_LOGIN_FAILED: 'STAFF_LOGIN_FAILED', STAFF_LOGIN_PAUSED: 'STAFF_LOGIN_PAUSED',
  MFA_ENROLL_STARTED: 'MFA_ENROLL_STARTED', MFA_FAILED: 'MFA_CODE_FAILED', MFA_PENDING: 'LOGIN_MFA_PENDING',
  STAFF_RESET_SENT: 'STAFF_PASSWORD_RESET_SENT', STAFF_RESET_CODE_FAILED: 'STAFF_PASSWORD_RESET_CODE_FAILED',
  STAFF_PASSWORD_SET: 'STAFF_PASSWORD_SET', STAFF_SIGNIN_PROVISIONED: 'STAFF_SIGNIN_PROVISIONED',
  STAFF_SIGNIN_CONFLICT: 'STAFF_SIGNIN_CONFLICT',
  KIOSK_CUSTOMER_LOOKUP: 'KIOSK_CUSTOMER_LOOKUP', KIOSK_TRADEIN_COMPLETED: 'KIOSK_TRADEIN_COMPLETED', KIOSK_ONLINE_TAKEN: 'KIOSK_ONLINE_TRADEIN_TAKEN',
  KIOSK_SERVICE_ITEM_SAVED: 'KIOSK_SERVICE_ITEM_SAVED', KIOSK_ORDER_CREATED: 'KIOSK_ORDER_CREATED', KIOSK_ORDER_STATUS: 'KIOSK_ORDER_STATUS', KIOSK_STOCK_ITEM_SAVED: 'KIOSK_STOCK_ITEM_SAVED', KIOSK_STOCK_MOVED: 'KIOSK_STOCK_MOVED',
  KIOSK_STORE_SAVED: 'KIOSK_STORE_SAVED', KIOSK_SECTION_SAVED: 'KIOSK_SECTION_SAVED', KIOSK_PURCHASE: 'KIOSK_PURCHASE', KIOSK_PURCHASE_ORDER: 'KIOSK_PURCHASE_ORDER', KIOSK_TRANSFER: 'KIOSK_TRANSFER', KIOSK_PROTECTION_PLAN: 'KIOSK_PROTECTION_PLAN',
  CUSTOMER_REGISTERED: 'CUSTOMER_REGISTERED', EMPLOYEE_REQUESTED: 'EMPLOYEE_ACCESS_REQUESTED',
  PROFILE_LINKED: 'AUTH_PROFILE_LINKED',
  STAFF_APPROVED: 'STAFF_APPROVED', STAFF_REJECTED: 'STAFF_REJECTED', ROLE_CHANGED: 'ROLE_CHANGED',
  VENDOR_ASSIGNED: 'VENDOR_ASSIGNED', BRANCH_ASSIGNED: 'BRANCH_ASSIGNED',
  STAFF_ENABLED: 'STAFF_ENABLED', STAFF_DISABLED: 'STAFF_DISABLED', ACCESS_DENIED: 'ACCESS_DENIED',
  VENDOR_CREATED: 'VENDOR_CREATED', VENDOR_UPDATED: 'VENDOR_UPDATED',
  BRANCH_CREATED: 'BRANCH_CREATED', BRANCH_UPDATED: 'BRANCH_UPDATED',
  BRAND_CREATED: 'BRAND_CREATED', BRAND_UPDATED: 'BRAND_UPDATED',
  CATEGORY_CREATED: 'CATEGORY_CREATED', CATEGORY_UPDATED: 'CATEGORY_UPDATED',
  PRODUCT_CREATED: 'PRODUCT_CREATED', PRODUCT_UPDATED: 'PRODUCT_UPDATED',
  VARIANT_CREATED: 'VARIANT_CREATED', VARIANT_UPDATED: 'VARIANT_UPDATED',
  COLOR_CREATED: 'COLOR_CREATED', COLOR_UPDATED: 'COLOR_UPDATED',
  MEDIA_UPLOADED: 'MEDIA_UPLOADED', BULK_IMPORT: 'BULK_IMPORT',
  BASE_PRICE_SET: 'BASE_PRICE_SET', VENDOR_PRICE_SET: 'VENDOR_PRICE_SET',
  PRICE_RETIRED: 'PRICE_RETIRED', PRICE_CANCELLED: 'PRICE_CANCELLED',
  GRADE_RULE_CHANGED: 'GRADE_RULE_CHANGED', COMMISSION_RULE_SET: 'COMMISSION_RULE_SET',
  TRADEIN_CREATED: 'TRADEIN_CREATED', INSPECTION_STARTED: 'INSPECTION_STARTED', INSPECTION_SAVED: 'INSPECTION_SAVED',
  PHOTOS_UPLOADED: 'PHOTOS_UPLOADED', GRADE_COMPUTED: 'GRADE_COMPUTED_AUTOMATICALLY', GRADE_BLOCKED: 'DEVICE_BLOCKED_BY_RULE',
  INSPECTION_RULE_SET: 'INSPECTION_RULE_CHANGED', OFFER_SUBMITTED: 'FINAL_OFFER_SUBMITTED',
  MANUAL_OVERRIDE: 'MANUAL_PRICE_OVERRIDE', CUSTOMER_ACCEPTED: 'CUSTOMER_ACCEPTED', CUSTOMER_DECLINED: 'CUSTOMER_DECLINED',
  DEVICE_RECEIVED: 'DEVICE_RECEIVED', DEVICE_RETURN_START: 'DEVICE_RETURN_STARTED', DEVICE_RETURNED: 'DEVICE_RETURNED',
  VOUCHER_ISSUED: 'VOUCHER_ISSUED', VOUCHER_BLOCKED: 'VOUCHER_BLOCKED_NO_DEVICE', VOUCHER_VOIDED: 'VOUCHER_VOIDED',
  VOUCHER_REISSUED: 'VOUCHER_REISSUED',
  COLLECTION_CREATED: 'COLLECTION_BATCH_CREATED', COLLECTION_MARKED: 'COLLECTION_MARKED_COLLECTED',
  COLLECTION_CLOSED: 'COLLECTION_CLOSED', COLLECTION_CANCELLED: 'COLLECTION_BATCH_CANCELLED',
  DEVICE_COLLECTED: 'DEVICE_COLLECTED', DEVICE_NOT_COLLECTED: 'DEVICE_NOT_COLLECTED',
  SETTLEMENT_CREATED: 'SETTLEMENT_CREATED', SETTLEMENT_SUBMITTED: 'SETTLEMENT_SUBMITTED',
  SETTLEMENT_APPROVED: 'SETTLEMENT_APPROVED', SETTLEMENT_PAID: 'SETTLEMENT_PAID', SETTLEMENT_CLOSED: 'SETTLEMENT_CLOSED',
  SETTLEMENT_CANCELLED: 'SETTLEMENT_CANCELLED', SETTLEMENT_REOPENED: 'SETTLEMENT_RETURNED_TO_DRAFT',
  TRADEIN_CLOSED: 'TRADEIN_CLOSED',
  OWNER_APPROVAL_REQUESTED: 'OWNER_APPROVAL_REQUESTED', OWNER_APPROVED: 'OWNER_APPROVED',
  OWNER_SENT_BACK: 'OWNER_SENT_BACK', OWNER_REJECTED: 'OWNER_REJECTED',
  VENDOR_PAYMENT_SENT: 'VENDOR_PAYMENT_SENT', PAYMENT_RECEIPT_UPLOADED: 'PAYMENT_RECEIPT_UPLOADED',
  VENDOR_FUNDS_CONFIRMED: 'VENDOR_FUNDS_CONFIRMED',
  ESTIMATE_GIVEN: 'CUSTOMER_ESTIMATE_GIVEN', QUESTIONNAIRE_SAVED: 'CUSTOMER_QUESTIONNAIRE_SAVED',
  GRADE_OVERRIDDEN: 'GRADE_OVERRIDDEN_BY_ADMIN',
  SETTINGS_CHANGED: 'SETTINGS_CHANGED',
  IDEMPOTENT_REPLAY: 'IDEMPOTENT_REPLAY',
  CUSTOMER_STATUS_CHANGED: 'CUSTOMER_STATUS_CHANGED',
  CUSTOMER_PROFILE_UPDATED: 'CUSTOMER_PROFILE_UPDATED',
  RECONCILIATION_RUN: 'RECONCILIATION_RUN',
} as const;

export const NOTIFY = {
  TRADEIN_NEW: 'TRADEIN_NEW', INSPECTION_DONE: 'INSPECTION_DONE', OFFER_READY: 'OFFER_READY',
  VOUCHER_READY: 'VOUCHER_READY', COLLECTION_READY: 'COLLECTION_READY', COLLECTION_EXCEPTION: 'COLLECTION_EXCEPTION',
  SETTLEMENT_CREATED: 'SETTLEMENT_CREATED', SETTLEMENT_PAID: 'SETTLEMENT_PAID', STAFF_PENDING: 'STAFF_PENDING',
  OWNER_APPROVAL_NEEDED: 'OWNER_APPROVAL_NEEDED', OWNER_APPROVED: 'OWNER_APPROVED',
  // FINANCE_* rows are the ones the accountant sees.
  FINANCE_PAYMENT_DUE: 'FINANCE_PAYMENT_DUE', FINANCE_PAYMENT_SENT: 'FINANCE_PAYMENT_SENT',
  FINANCE_PAYMENT_CONFIRMED: 'FINANCE_PAYMENT_CONFIRMED',
} as const;

/* ---------------------------------------------------------- OTP limits */

/** 3.1 defaults (CFG.OTP); each can be overridden by environment within the same bounds. */
export const OTP_DEFAULTS = {
  LENGTH: 6,
  TTL_MINUTES: 5,
  RESEND_COOLDOWN_S: 60,
  MAX_ATTEMPTS: 5,
  MAX_SENDS_PER_HOUR: 6,
  MAX_SENDS_PER_DAY: 12,
  GLOBAL_MAX_PER_HOUR: 300,
  GLOBAL_MAX_PER_DAY: 2000,
  REGISTER_GLOBAL_MAX_PER_HOUR: 60,
  REGISTER_GLOBAL_MAX_PER_DAY: 300,
} as const;

/**
 * The version of the trade-in terms and conditions the customer accepts (apps/web/qm-terms.js holds the
 * text). Change both together; an acceptance is recorded in the audit log with this version.
 */
export const TERMS_VERSION = '2026-12-14';
