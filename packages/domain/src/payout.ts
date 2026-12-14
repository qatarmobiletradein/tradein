/**
 * Payout methods (approved business update 2026-12-05).
 *
 * Each vendor has its own list, enabled/disabled by the Super Admin in
 * public.vendor_payout_methods. A vendor with no configured method keeps the
 * earlier behaviour (PARTNER_VOUCHER: the partner issues a voucher and the
 * trade-in is complete at that point).
 *
 * Carrefour issues MY CLUB credit / external vouchers OFFLINE and confirms them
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
    method: 'CARREFOUR_CLUB_CREDIT', label: 'Carrefour MY CLUB credit', labelAr: 'رصيد كارفور ماي كلوب',
    hint: 'Credited to the Carrefour MY CLUB account of your registered mobile number.',
    hintAr: 'يُضاف إلى حساب كارفور ماي كلوب المرتبط برقم جوالك المسجل.',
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

/**
 * What the customer is told when a payout is issued (owner decision 2026-12-09, at Carrefour's request:
 * Carrefour pays the customer in its own systems and Qatar Mobile has no part in handing over the value).
 * For the partner-paid methods the words say who paid and where to ask, and carry no internal number.
 * `amount` / `amountAr` are already formatted ("2,000.00 QAR" / "2,000.00 ر.ق").
 */
export interface PayoutWords { title: string; titleAr: string; note: string; noteAr: string; sms: string }
export function payoutWords(method: PayoutMethod, amount: string, amountAr: string, portalUrl: string, reminder = false): PayoutWords {
  const url = portalUrl.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const pre = reminder ? 'Reminder: ' : '';
  const preAr = reminder ? 'تذكير: ' : '';
  const sms = (ar: string, en: string) => `${preAr}${ar} أكّد الاستلام: ${url}\n${pre}${en} Confirm receipt: ${url}`;
  switch (method) {
    case 'CARREFOUR_CLUB_CREDIT':
      return {
        title: `Carrefour added ${amount} to your Carrefour MY CLUB account`,
        titleAr: `أضافت كارفور ${amountAr} إلى حساب كارفور ماي كلوب الخاص بك`,
        note: 'Paid directly by Carrefour. For any question about the credit, please contact Carrefour.',
        noteAr: 'تم الصرف مباشرة من كارفور. لأي استفسار عن الرصيد يرجى التواصل مع كارفور.',
        sms: sms(`أضافت كارفور ${amountAr} إلى حساب كارفور ماي كلوب لرقمك.`, `Carrefour added ${amount} to your Carrefour MY CLUB account.`),
      };
    case 'EXTERNAL_VOUCHER':
      return {
        title: `Carrefour issued you a voucher of ${amount}`,
        titleAr: `أصدرت لك كارفور قسيمة بقيمة ${amountAr}`,
        note: 'Issued directly by Carrefour. For any question about the voucher, please contact Carrefour.',
        noteAr: 'صدرت القسيمة مباشرة من كارفور. لأي استفسار عنها يرجى التواصل مع كارفور.',
        sms: sms(`أصدرت لك كارفور قسيمة بقيمة ${amountAr}.`, `Carrefour issued you a voucher of ${amount}.`),
      };
    case 'CASH':
      return {
        title: `Cash payment of ${amount}`, titleAr: `دفع نقدي بقيمة ${amountAr}`, note: '', noteAr: '',
        sms: sms(`تم دفع ${amountAr} نقداً لعملية الاستبدال.`, `Cash payment of ${amount} for your trade-in.`),
      };
    case 'QM_VOUCHER':
      return {
        title: `Your Qatar Mobile voucher for ${amount} is ready`, titleAr: `قسيمة قطر موبايل بقيمة ${amountAr} جاهزة`, note: '', noteAr: '',
        sms: sms(`قسيمة قطر موبايل بقيمة ${amountAr} جاهزة.`, `Your Qatar Mobile voucher for ${amount} is ready.`),
      };
    default:
      return {
        title: `${PAYOUT_INFO[method]?.label ?? 'Payout'} of ${amount} issued`, titleAr: `تم إصدار ${PAYOUT_INFO[method]?.labelAr ?? 'القيمة'} بقيمة ${amountAr}`,
        note: '', noteAr: '',
        sms: sms(`تم إصدار قيمة الاستبدال ${amountAr}.`, `Your trade-in value of ${amount} was issued.`),
      };
  }
}
