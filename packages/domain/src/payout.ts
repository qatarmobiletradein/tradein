/**
 * Payout methods (approved business update 2026-12-05).
 *
 * Each vendor has its own list, enabled/disabled by the Super Admin in
 * public.vendor_payout_methods. A vendor with no configured method keeps the
 * earlier behaviour (PARTNER_VOUCHER: the partner issues a voucher and the
 * trade-in is complete at that point).
 *
 * Carrefour issues CLUB credit / external vouchers OFFLINE and confirms them
 * manually; the record says so (MANUAL_VENDOR_CONFIRMATION). A future direct
 * integration would record EXTERNAL_API_VERIFIED instead; none exists today.
 */

export const PAYOUT_METHODS = ['QM_VOUCHER', 'CASH', 'CARREFOUR_CLUB_CREDIT', 'EXTERNAL_VOUCHER', 'PARTNER_VOUCHER'] as const;
export type PayoutMethod = (typeof PAYOUT_METHODS)[number];

export type IssuanceVerification = 'SYSTEM_ISSUED' | 'MANUAL_VENDOR_CONFIRMATION' | 'CASH_HANDOVER' | 'EXTERNAL_API_VERIFIED';

export interface PayoutMethodInfo {
  method: PayoutMethod;
  label: string;
  labelAr: string;
  /** Short line for the customer when choosing. */
  hint: string;
  hintAr: string;
  /** Who issues it: the system (QM voucher), a vendor employee outside the system, or cash at the counter. */
  verification: IssuanceVerification;
  /** Number prefix of the payout record; null = the vendor's own code (CAR-20261205-0001). */
  numberPrefix: string | null;
  /** The customer must confirm receipt before the trade-in is complete. */
  requiresAck: boolean;
  /** Redeemable at Qatar Mobile with a QR code. */
  redeemable: boolean;
  /** Only an employee of the vendor itself may confirm the issuance (never a platform user on its behalf). */
  vendorEmployeeOnly: boolean;
  /** The customer's registered mobile is the account identifier at the vendor. */
  mobileIsAccount: boolean;
}

export const PAYOUT_INFO: Record<PayoutMethod, PayoutMethodInfo> = {
  QM_VOUCHER: {
    method: 'QM_VOUCHER', label: 'Qatar Mobile digital voucher', labelAr: 'قسيمة قطر موبايل الرقمية',
    hint: 'A digital voucher with a QR code, redeemable at Qatar Mobile.', hintAr: 'قسيمة رقمية برمز QR تُستبدل لدى قطر موبايل.',
    verification: 'SYSTEM_ISSUED', numberPrefix: 'QMV', requiresAck: true, redeemable: true, vendorEmployeeOnly: false, mobileIsAccount: false,
  },
  CASH: {
    method: 'CASH', label: 'Cash payment', labelAr: 'دفع نقدي',
    hint: 'The approved value paid in cash at the branch.', hintAr: 'تُدفع القيمة المعتمدة نقدًا في الفرع.',
    verification: 'CASH_HANDOVER', numberPrefix: 'QMC', requiresAck: true, redeemable: false, vendorEmployeeOnly: false, mobileIsAccount: false,
  },
  CARREFOUR_CLUB_CREDIT: {
    method: 'CARREFOUR_CLUB_CREDIT', label: 'Carrefour CLUB credit', labelAr: 'رصيد كارفور كلوب',
    hint: 'Credited to the Carrefour CLUB account of your registered mobile number.',
    hintAr: 'يُضاف إلى حساب كارفور كلوب المرتبط برقم جوالك المسجل.',
    verification: 'MANUAL_VENDOR_CONFIRMATION', numberPrefix: null, requiresAck: true, redeemable: false, vendorEmployeeOnly: true, mobileIsAccount: true,
  },
  EXTERNAL_VOUCHER: {
    method: 'EXTERNAL_VOUCHER', label: 'Carrefour voucher', labelAr: 'قسيمة كارفور',
    hint: 'A Carrefour voucher issued to you by Carrefour staff.', hintAr: 'قسيمة كارفور يصدرها لك موظفو كارفور.',
    verification: 'MANUAL_VENDOR_CONFIRMATION', numberPrefix: null, requiresAck: true, redeemable: false, vendorEmployeeOnly: true, mobileIsAccount: true,
  },
  PARTNER_VOUCHER: {
    method: 'PARTNER_VOUCHER', label: 'Partner voucher', labelAr: 'قسيمة الشريك',
    hint: 'A voucher issued by the partner.', hintAr: 'قسيمة يصدرها الشريك.',
    verification: 'MANUAL_VENDOR_CONFIRMATION', numberPrefix: null, requiresAck: false, redeemable: false, vendorEmployeeOnly: false, mobileIsAccount: false,
  },
};

export const isPayoutMethod = (v: unknown): v is PayoutMethod => typeof v === 'string' && (PAYOUT_METHODS as readonly string[]).includes(v);

export const VERIFICATION_LABEL: Record<IssuanceVerification, string> = {
  SYSTEM_ISSUED: 'Issued by the Qatar Mobile system',
  MANUAL_VENDOR_CONFIRMATION: 'Manually confirmed by the vendor employee (not independently verified)',
  CASH_HANDOVER: 'Cash handover recorded by the employee',
  EXTERNAL_API_VERIFIED: 'Verified with the vendor system',
};

export const ACK_STATUS = { NOT_REQUIRED: 'NOT_REQUIRED', PENDING: 'PENDING', CONFIRMED: 'CONFIRMED', NOT_RECEIVED: 'NOT_RECEIVED' } as const;
export type AckStatus = (typeof ACK_STATUS)[keyof typeof ACK_STATUS];
export const ACK_LABEL: Record<AckStatus, string> = {
  NOT_REQUIRED: 'Not required', PENDING: 'Awaiting customer confirmation', CONFIRMED: 'Confirmed by customer', NOT_RECEIVED: 'Reported not received',
};

/** The exact sentence the customer confirms (stored with the acknowledgment). */
export const ackText = (amount: string, currency = 'QAR'): string =>
  `I confirm that I have received the full trade-in value of ${currency} ${amount}.`;

export const SETTLEMENT_MODES = ['VENDOR_PAYMENT', 'INTERNAL'] as const;
export type SettlementMode = (typeof SETTLEMENT_MODES)[number];

/** Payout-related audit actions (written by the API in the same transaction as the change). */
export const PAYOUT_ACTIONS = {
  METHOD_CONFIG_CHANGED: 'PAYOUT_METHOD_CONFIG_CHANGED',
  SETTLEMENT_MODE_CHANGED: 'VENDOR_SETTLEMENT_MODE_CHANGED',
  METHOD_SELECTED: 'PAYOUT_METHOD_SELECTED',
  METHOD_REFUSED: 'PAYOUT_METHOD_REFUSED',
  ISSUED: 'PAYOUT_ISSUED',
  CUSTOMER_CONFIRMED: 'PAYOUT_CUSTOMER_CONFIRMED',
  CUSTOMER_NOT_RECEIVED: 'PAYOUT_CUSTOMER_NOT_RECEIVED',
  ISSUE_RESOLVED: 'PAYOUT_ISSUE_RESOLVED',
  VOUCHER_REDEEMED: 'VOUCHER_REDEEMED',
  VOUCHER_VERIFIED: 'VOUCHER_VERIFIED',
  INTERNAL_CLOSED: 'TRADEIN_CLOSED_INTERNAL',
  DOCUMENT_PRINTED: 'DOCUMENT_GENERATED',
  EXPORTED: 'DATA_EXPORTED',
  USER_DELETED: 'STAFF_DELETED',
  USER_DELETE_REFUSED: 'STAFF_DELETE_REFUSED',
} as const;
