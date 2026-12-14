/**
 * Vendor payout methods, customer acknowledgment, payout issues, QM voucher redemption, orders/reports/
 * documents and user deletion (approved business update 2026-12-05), through the HTTP API, plus the
 * database's own second line of defence.
 */
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HAS_DB } from '../helpers/db.js';
import { createTestApp, idemKey, makeImei, GOOD_ANSWERS, type TestApp } from '../helpers/app.js';
import { RECEIPT_PDF, accountant, actors, inspectAndOffer, ok, tradeIn, type Actors } from '../helpers/flow.js';

describe.skipIf(!HAS_DB)('vendor payout methods and customer acknowledgment', () => {
  let t: TestApp; let a: Actors; let acct = ''; let crfAdmin = ''; let crfStaff = ''; let otherCustomer = '';
  beforeAll(async () => {
    t = await createTestApp(); a = await actors(t); acct = await accountant(t);
    const q = (sql: string, args: unknown[] = []) => t.deps.pool.query(sql, args);
    // A second, Carrefour-like vendor (fictional) with its own branch, admin and staff.
    await q(`insert into public.vendors (id, name, code, default_commission_rate, status) values ('VND-009', 'Hypermarket Partner (fictional)', 'CRF', 0.05, 'ACTIVE') on conflict do nothing`);
    await q(`insert into public.branches (id, vendor_id, name, active) values ('BR-0099', 'VND-009', 'Hyper Mall (fictional)', true) on conflict do nothing`);
    await q(`insert into public.app_users (id, full_name, phone, role, vendor_id, status) values ('USR-00081', 'Hyper Admin', '+97430000081', 'VENDOR_ADMIN', 'VND-009', 'ACTIVE') on conflict do nothing`);
    await q(`insert into public.app_users (id, full_name, phone, role, vendor_id, branch_id, status) values ('USR-00082', 'Hyper Staff', '+97430000082', 'VENDOR_STAFF', 'VND-009', 'BR-0099', 'ACTIVE') on conflict do nothing`);
    await q(`insert into public.customers (id, full_name, phone, status) values ('CUS-00009', 'Second Customer', '+97430000019', 'ACTIVE') on conflict do nothing`);
    crfAdmin = await t.tokenFor('USR-00081'); crfStaff = await t.tokenFor('USR-00082'); otherCustomer = await t.tokenFor('CUS-00009');
  });
  afterAll(async () => { await t?.close(); });

  const q = (sql: string, args: unknown[] = []) => t.deps.pool.query(sql, args);
  const setMethod = (vendorId: string, method: string, enabled: boolean, who = a.sa) =>
    t.call('admin.savePayoutMethod', who, { vendorId, method, enabled }, idemKey());

  async function toHandover(vendorId: string, branchId: string, payoutMethod?: string, customer = a.customer) {
    const imei = makeImei();
    const sub = await ok(t.call('customer.submitTradeIn', customer, { vendorId, branchId, variantId: 'VAR-000001', colorId: 'CLR-000001', imei, conditionAnswers: GOOD_ANSWERS }, idemKey()));
    const id = String(sub.tradeInId);
    await inspectAndOffer(t, a.tech, id, imei);
    await ok(t.call('customer.acceptOffer', customer, { tradeInId: id, payoutMethod }, idemKey()));
    await ok(t.call('tech.receiveDevice', a.tech, { tradeInId: id }, idemKey()));
    return { id, imei };
  }
  const notes = async (tradeInId: string) => (await q(
    `select id, title, action_state, action_payload from public.notifications where action_type = 'PAYOUT_ACK' and entity_id = $1 order by created_at, id`, [tradeInId])).rows;

  it('Super Admin configures methods per vendor (audited); a QM admin cannot; a vendor needs at least one method', async () => {
    expect((await setMethod('VND-001', 'QM_VOUCHER', true, a.finance)).status).toBe(403);
    await ok(setMethod('VND-001', 'QM_VOUCHER', true));
    await ok(setMethod('VND-001', 'CASH', true));
    await ok(t.call('admin.saveSettlementMode', a.sa, { vendorId: 'VND-001', settlementMode: 'INTERNAL' }, idemKey()));
    await ok(setMethod('VND-009', 'CARREFOUR_CLUB_CREDIT', true));
    await ok(setMethod('VND-009', 'EXTERNAL_VOUCHER', true));
    const cfg = await ok(t.call('admin.payoutConfig', a.finance, {}));
    const demo = (cfg.vendors as { vendorId: string; enabled: string[]; settlementMode: string }[]).find((v) => v.vendorId === 'VND-001')!;
    expect(demo.enabled).toEqual(['QM_VOUCHER', 'CASH']);
    expect(demo.settlementMode).toBe('INTERNAL');
    expect((await q(`select count(*)::int as n from public.audit_logs where action = 'PAYOUT_METHOD_CONFIG_CHANGED'`)).rows[0].n).toBe(4);
    await ok(setMethod('VND-009', 'EXTERNAL_VOUCHER', false));
    expect((await setMethod('VND-009', 'CARREFOUR_CLUB_CREDIT', false)).status).toBe(422); // would leave none
    await ok(setMethod('VND-009', 'EXTERNAL_VOUCHER', true));
  });

  it('disabled methods are hidden from the customer and refused by the backend; existing selections are preserved', async () => {
    const imei = makeImei();
    const sub = await ok(t.call('customer.submitTradeIn', a.customer, { vendorId: 'VND-001', branchId: 'BR-0001', variantId: 'VAR-000001', colorId: 'CLR-000001', imei, conditionAnswers: GOOD_ANSWERS }, idemKey()));
    const id = String(sub.tradeInId);
    await inspectAndOffer(t, a.tech, id, imei);
    await ok(setMethod('VND-001', 'CASH', false));
    const m = await ok(t.call('customer.payoutMethods', a.customer, { tradeInId: id }));
    expect((m.methods as { method: string }[]).map((x) => x.method)).toEqual(['QM_VOUCHER']);
    const refused = await t.call('customer.acceptOffer', a.customer, { tradeInId: id, payoutMethod: 'CASH' }, idemKey());
    expect(refused.status).toBe(422);
    expect((await tradeIn(t, id)).status).toBe('FINAL_OFFER_READY');
    expect((await q(`select count(*)::int as n from public.audit_logs where action = 'PAYOUT_METHOD_REFUSED' and object_id = $1`, [id])).rows[0].n).toBe(1);
    // One enabled method: chosen for the customer.
    const acc = await ok(t.call('customer.acceptOffer', a.customer, { tradeInId: id }, idemKey()));
    expect(acc.payoutMethod).toBe('QM_VOUCHER');
    await ok(setMethod('VND-001', 'CASH', true));
  });

  it('QM voucher: issued once, actionable notification, staff verify + atomic redemption, customer confirms -> completed and closed (internal vendor)', async () => {
    const { id } = await toHandover('VND-001', 'BR-0001', 'QM_VOUCHER');
    const v = await ok(t.call('vendor.issuePayout', a.mgrMall, { tradeInId: id }, idemKey()));
    expect(v.payoutMethod).toBe('QM_VOUCHER');
    expect(String(v.voucherNumber)).toMatch(/^QMV-\d{8}-\d{4}$/);
    const dup = await t.call('vendor.issuePayout', a.mgrMall, { tradeInId: id }, idemKey());
    expect(dup.status).toBe(422);
    const row = (await q('select * from public.vouchers where id = $1', [v.voucherId])).rows[0];
    expect(row).toMatchObject({ payout_method: 'QM_VOUCHER', issuance_verification: 'SYSTEM_ISSUED', redemption_status: 'UNREDEEMED', customer_mobile: '+97430000010' });
    expect(row.qr_token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(row.expires_at).not.toBeNull();
    let ti = await tradeIn(t, id);
    expect(ti.customer_ack_status).toBe('PENDING');

    // Customer: actionable notification with the voucher actions; status not completed yet.
    const list = await ok(t.call('notify.list', a.customer, {}));
    const n = (list.notifications as Record<string, unknown>[]).find((x) => x.entityId === id && x.actionType === 'PAYOUT_ACK')!;
    expect(n.actionState).toBe('PENDING');
    expect(n.action).toMatchObject({ tradeInId: id, method: 'QM_VOUCHER', voucherNumber: v.voucherNumber, canViewVoucher: true, mobile: '+974 3000 0010' });
    expect(String((n.action as Record<string, unknown>).ackText)).toMatch(/^I confirm that I have received the full trade-in value of QAR [\d,.]+\.$/);
    const cv = (await ok(t.call('customer.tradeIn', a.customer, { tradeInId: id }))).tradeIn as Record<string, unknown>;
    expect(cv.statusLabel).toBe('Please confirm receipt');
    const tq = await ok(t.call('tech.queues', a.tech, {}));
    expect((tq.completed as { tradeInId: string }[]).map((x) => x.tradeInId)).not.toContain(id);
    expect((tq.awaitingCustomerAck as { tradeInId: string }[]).map((x) => x.tradeInId)).toContain(id);
    // The vendor's staff never see the notification's action payload and cannot confirm on the customer's behalf.
    expect((await t.call('customer.confirmReceipt', a.mgrMall, { tradeInId: id, confirm: true }, idemKey())).status).toBe(403);
    expect((await t.call('customer.confirmReceipt', otherCustomer, { tradeInId: id, confirm: true }, idemKey())).status).toBe(404);

    // Documents: the voucher document carries its QR token; printing changes nothing.
    const doc = (await ok(t.call('customer.document', a.customer, { tradeInId: id }))).document as Record<string, unknown>;
    expect(doc).toMatchObject({ type: 'QM_VOUCHER', number: v.voucherNumber, qrToken: row.qr_token, validity: 'Valid' });
    expect((await t.call('customer.document', otherCustomer, { tradeInId: id })).status).toBe(404);
    expect((await tradeIn(t, id)).customer_ack_status).toBe('PENDING');

    // Public verification: no customer data.
    const pub = await t.app.inject({ method: 'GET', url: `/v1/public/verify?t=${row.qr_token}` });
    const pv = pub.json() as Record<string, unknown>;
    expect(pv).toMatchObject({ ok: true, kind: 'VOUCHER', number: v.voucherNumber, valid: true });
    expect(JSON.stringify(pv)).not.toMatch(/Demo Customer|30000010|3000 0010/);

    // Staff verification and redemption: once, atomically; another partner cannot see it.
    const ver = await ok(t.call('voucher.verify', a.mgrMall, { token: row.qr_token }));
    expect((ver.voucher as Record<string, unknown>).state).toBe('VALID');
    expect((await t.call('voucher.verify', crfAdmin, { token: row.qr_token })).status).toBe(404);
    expect((await t.call('voucher.redeem', a.mgrMall, { token: row.qr_token }, idemKey())).status).toBe(422); // reference required
    const red = await ok(t.call('voucher.redeem', a.mgrMall, { token: row.qr_token, transactionReference: 'POS-778' }, idemKey()));
    expect((red.voucher as Record<string, unknown>).state).toBe('REDEEMED');
    const again = await t.call('voucher.redeem', a.partnerAdmin, { voucherNumber: v.voucherNumber, transactionReference: 'POS-779', branchId: 'BR-0002' }, idemKey());
    expect(again.status).toBe(422);
    expect(String(again.body.message)).toMatch(/already redeemed/);
    const rv = (await q('select * from public.vouchers where id = $1', [v.voucherId])).rows[0];
    expect(rv).toMatchObject({ redemption_status: 'REDEEMED', redeemed_branch_id: 'BR-0001', redemption_reference: 'POS-778' });
    await expect(q(`update public.vouchers set redemption_status = 'UNREDEEMED' where id = $1`, [v.voucherId])).rejects.toThrow(/redemption is final/);
    // Redemption did not acknowledge receipt (separate actions).
    expect((await tradeIn(t, id)).customer_ack_status).toBe('PENDING');

    // Customer confirms from the notification: recorded, notification updated, trade-in closed (internal vendor).
    const c = await ok(t.call('customer.confirmReceipt', a.customer, { tradeInId: id, notificationId: n.notificationId, confirm: true }, idemKey()));
    expect(c.message).toBe('Trade-In Completed.');
    ti = await tradeIn(t, id);
    expect(ti).toMatchObject({ customer_ack_status: 'CONFIRMED', status: 'CLOSED' });
    const ack = (await q('select * from public.payout_acknowledgments where trade_in_id = $1', [id])).rows;
    expect(ack).toHaveLength(1);
    expect(ack[0]).toMatchObject({ customer_id: 'CUS-00001', response: 'CONFIRMED', voucher_id: v.voucherId });
    expect(ack[0].acknowledgment_text).toMatch(/full trade-in value of QAR/);
    const [nn] = await notes(id);
    expect(nn).toMatchObject({ action_state: 'CONFIRMED', title: 'Trade-In Completed' });
    await expect(q('update public.payout_acknowledgments set amount = 0 where trade_in_id = $1', [id])).rejects.toThrow(/append-only/);
    const tq2 = await ok(t.call('tech.queues', a.tech, {}));
    expect((tq2.completed as { tradeInId: string }[]).map((x) => x.tradeInId)).toContain(id);
    // Internal vendor: never in the accountant's queue.
    const fq = await ok(t.call('finance.queue', acct, {}));
    expect((fq.awaitingPayment as { tradeInId: string }[]).map((x) => x.tradeInId)).not.toContain(id);
    // A second confirmation is a no-op.
    expect((await ok(t.call('customer.confirmReceipt', a.customer, { tradeInId: id, confirm: true }, idemKey()))).alreadyConfirmed).toBe(true);
  });

  it('cash payment: needs the handover confirmation, gets a receipt number, and waits for the customer', async () => {
    const { id } = await toHandover('VND-001', 'BR-0001', 'CASH');
    expect((await t.call('vendor.issuePayout', a.mgrMall, { tradeInId: id }, idemKey())).status).toBe(422);
    const v = await ok(t.call('vendor.issuePayout', a.mgrMall, { tradeInId: id, cashHandedOver: true }, idemKey()));
    expect(String(v.voucherNumber)).toMatch(/^QMC-/);
    const row = (await q('select * from public.vouchers where id = $1', [v.voucherId])).rows[0];
    expect(row).toMatchObject({ payout_method: 'CASH', issuance_verification: 'CASH_HANDOVER', qr_token: null, redemption_status: 'NOT_APPLICABLE' });
    expect((await tradeIn(t, id)).customer_ack_status).toBe('PENDING');
    const doc = (await ok(t.call('docs.get', a.mgrMall, { type: 'PAYOUT', id }))).document as Record<string, unknown>;
    expect(doc).toMatchObject({ type: 'CASH_RECEIPT', number: v.voucherNumber, branch: expect.any(String), issuedBy: expect.any(String) });
  });

  it('Carrefour: only its own employee confirms; not payable until the customer confirms; "not received" opens an issue; resolution asks again', async () => {
    const { id } = await toHandover('VND-009', 'BR-0099', 'CARREFOUR_CLUB_CREDIT');
    // The approved order is on the vendor's dashboard as ready to issue.
    const ol = await ok(t.call('orders.list', crfStaff, { issuanceStatus: 'READY_TO_ISSUE' }));
    expect((ol.orders as { tradeInId: string }[]).map((x) => x.tradeInId)).toContain(id);
    // Printing/exporting does not confirm anything.
    await ok(t.call('docs.get', crfStaff, { type: 'ORDER', id }));
    await ok(t.call('orders.export', crfStaff, { ids: [id], format: 'csv' }));
    expect((await tradeIn(t, id)).voucher_id).toBeNull();
    // A Qatar Mobile administrator cannot confirm Carrefour's manual credit on its behalf.
    expect((await t.call('vendor.issuePayout', a.sa, { tradeInId: id, externalReference: 'X' }, idemKey())).status).toBe(403);
    const v = await ok(t.call('vendor.issuePayout', crfStaff, { tradeInId: id, externalReference: 'CLUB-TRX-5521', remarks: 'Credited at customer service desk' }, idemKey()));
    const row = (await q('select * from public.vouchers where id = $1', [v.voucherId])).rows[0];
    expect(row).toMatchObject({ payout_method: 'CARREFOUR_CLUB_CREDIT', issuance_verification: 'MANUAL_VENDOR_CONFIRMATION', external_reference: 'CLUB-TRX-5521',
      customer_mobile: '+97430000010', issued_by: 'USR-00082', issued_by_name: 'Hyper Staff' });
    expect(String(row.voucher_number)).toMatch(/^CRF-/);
    const audits = (await q(`select details from public.audit_logs where action = 'PAYOUT_ISSUED' and object_id = $1`, [id])).rows;
    expect(audits[0].details).toMatchObject({ employeeId: 'USR-00082', externalReference: 'CLUB-TRX-5521' });
    expect((await t.call('vendor.issuePayout', crfAdmin, { tradeInId: id, externalReference: 'AGAIN' }, idemKey())).status).toBe(422); // no duplicate

    // Not payable yet: neither through the queue nor directly (API and database).
    await ok(t.call('admin.approveTradeIn', a.sa, { tradeInId: id, decision: 'APPROVE' }, idemKey()));
    let fq = await ok(t.call('finance.queue', acct, {}));
    expect((fq.awaitingPayment as { tradeInId: string }[]).map((x) => x.tradeInId)).not.toContain(id);
    const early = await t.call('finance.recordPayment', acct, { vendorId: 'VND-009', tradeInIds: [id], paymentReference: 'TRF-1', receipt: RECEIPT_PDF }, idemKey());
    expect(early.status).toBe(422);
    expect(String(early.body.message)).toMatch(/not confirmed receipt/);

    // Customer: CLUB instructions mention the registered mobile; reports not received.
    const n = (await notes(id))[0];
    expect(n.action_payload.instructions).toMatch(/Carrefour MY CLUB account of your registered mobile number/);
    expect(n.action_payload.externalReference).toBe('CLUB-TRX-5521');
    const rep = await ok(t.call('customer.reportNotReceived', a.customer, { tradeInId: id, notificationId: n.id, details: 'Nothing in my app' }, idemKey()));
    expect(rep.issueId).toMatch(/^PIS-\d{5}$/);
    expect((await tradeIn(t, id)).customer_ack_status).toBe('NOT_RECEIVED');
    expect((await q(`select count(*)::int as n from public.notifications where entity_id = $1 and kind = 'COLLECTION_EXCEPTION'`, [id])).rows[0].n).toBe(2);
    expect((await t.call('customer.confirmReceipt', a.customer, { tradeInId: id, confirm: true }, idemKey())).status).toBe(422);
    const issues = await ok(t.call('payout.issues', crfAdmin, { status: 'OPEN' }));
    expect((issues.issues as { tradeInId: string }[]).map((x) => x.tradeInId)).toContain(id);
    expect((await t.call('payout.issues', a.mgrMall, {})).body.issues).toEqual([]); // another vendor sees nothing

    // The vendor investigates and resolves: acknowledgment is asked again (old notification superseded).
    expect((await t.call('payout.resolveIssue', crfAdmin, { issueId: rep.issueId }, idemKey())).status).toBe(422); // note required
    await ok(t.call('payout.resolveIssue', crfAdmin, { issueId: rep.issueId, note: 'Credit visible in CLUB back office, customer used old app login' }, idemKey()));
    const ns = await notes(id);
    expect(ns.map((x) => x.action_state)).toEqual(['SUPERSEDED', 'PENDING']);
    expect((await tradeIn(t, id)).customer_ack_status).toBe('PENDING');
    expect((await q(`select count(*)::int as n from public.vouchers where trade_in_id = $1`, [id])).rows[0].n).toBe(1); // no second payout

    // Confirmed -> payable -> paid -> vendor confirms funds -> closed.
    await ok(t.call('customer.confirmReceipt', a.customer, { tradeInId: id, notificationId: ns[1].id, confirm: true }, idemKey()));
    fq = await ok(t.call('finance.queue', acct, {}));
    expect((fq.awaitingPayment as { tradeInId: string }[]).map((x) => x.tradeInId)).toContain(id);
    const paid = await ok(t.call('finance.recordPayment', acct, { vendorId: 'VND-009', tradeInIds: [id], paymentReference: 'TRF-2', receipt: RECEIPT_PDF }, idemKey()));
    await ok(t.call('vendor.confirmFunds', crfAdmin, { paymentId: paid.paymentId }, idemKey()));
    expect((await tradeIn(t, id)).status).toBe('CLOSED');

    // Settlement statement and monthly report include the external reference and acknowledgment date.
    const st = (await ok(t.call('docs.get', crfAdmin, { type: 'SETTLEMENT', id: paid.paymentId }))).document as Record<string, unknown>;
    expect((st.lines as Record<string, unknown>[])[0]).toMatchObject({ tradeInId: id, externalReference: 'CLUB-TRX-5521', outstanding: 0, status: 'Completed' });
    const rep2 = await ok(t.call('reports.run', a.sa, { report: 'MONTHLY_SETTLEMENT', period: 'monthly' }));
    const line = (rep2.rows as Record<string, unknown>[]).find((r) => r.tradeInId === id)!;
    expect(line).toMatchObject({ externalReference: 'CLUB-TRX-5521', paymentReference: 'TRF-2', outstanding: 0 });
    expect(line.ackDate).not.toBe('');
  });

  it('database: a VENDOR_PAYMENT claim is refused while the customer has not confirmed', async () => {
    const { id } = await toHandover('VND-009', 'BR-0099', 'EXTERNAL_VOUCHER');
    await ok(t.call('vendor.issuePayout', crfStaff, { tradeInId: id, externalReference: 'EV-1' }, idemKey()));
    await q(`insert into public.settlements (id, vendor_id, kind, period_from, period_to, trade_in_count, customer_value_total, commission_total, settlement_total, currency, status, created_by, paid_at, paid_by, payment_reference)
             values ('STL-09999', 'VND-009', 'VENDOR_PAYMENT', now(), now(), 1, 1, 0, 1, 'QAR', 'PAID', 'test', now(), 'test', 'X')`);
    await expect(q(`update public.trade_ins set settlement_id = 'STL-09999', status = 'PAYMENT_SENT', payment_sent_at = now() where id = $1`, [id]))
      .rejects.toThrow(/customer has not confirmed receipt/);
    // A partner-paid vendor's trade-in never closes without the payment path, even once confirmed.
    await q(`update public.trade_ins set customer_ack_status = 'CONFIRMED', customer_ack_at = now() where id = $1`, [id]);
    await expect(q(`update public.trade_ins set status = 'CLOSED' where id = $1`, [id])).rejects.toThrow(/only for an internal vendor/);
  });

  it('orders: vendor scope, search by IMEI/mobile, selection across pages, XLSX export protected against formula injection', async () => {
    const { id, imei } = await toHandover('VND-009', 'BR-0099', 'CARREFOUR_CLUB_CREDIT');
    await q(`update public.trade_ins set customer_name = '=HYPERLINK("http://x","y")' where id = $1`, [id]);
    const byImei = await ok(t.call('orders.list', crfAdmin, { search: imei }));
    expect((byImei.orders as { tradeInId: string }[]).map((x) => x.tradeInId)).toEqual([id]);
    expect((byImei.orders as { imei: string }[])[0]!.imei).not.toBe(imei); // masked for the vendor
    const byPhone = await ok(t.call('orders.list', crfAdmin, { search: '30000010', pageSize: 5 }));
    expect(Number(byPhone.total)).toBeGreaterThan(0);
    expect((byPhone.allIds as string[]).length).toBe(Number(byPhone.total));
    expect(((await ok(t.call('orders.list', a.mgrMall, { search: imei }))).orders as unknown[]).length).toBe(0); // other vendor
    const x = await ok(t.call('orders.export', crfAdmin, { ids: [id], format: 'xlsx' }));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(String(x.base64), 'base64') as unknown as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    const values: string[] = [];
    ws.eachRow((r) => r.eachCell((c) => { values.push(String(c.value)); }));
    expect(values).toContain(`'=HYPERLINK("http://x","y")`);
    expect(values.some((v) => v.startsWith('=HYPERLINK'))).toBe(false);
    const csv = Buffer.from(String((await ok(t.call('orders.export', crfAdmin, { ids: [id], format: 'csv' }))).base64), 'base64').toString('utf8');
    expect(csv).toContain(`"'=HYPERLINK(""http://x"",""y"")"`);
  });

  it('reports: every report runs for admin, accountant and vendor manager with consistent totals; XLSX export works', async () => {
    const cat = await ok(t.call('reports.run', a.sa, {}));
    for (const r of cat.catalogue as { id: string }[]) {
      for (const who of [a.sa, acct, crfAdmin]) {
        const res = await ok(t.call('reports.run', who, { report: r.id, period: 'yearly' }));
        const rows = res.rows as Record<string, unknown>[];
        for (const c of res.columns as { key: string; type?: string; total?: boolean }[]) {
          if (c.total && c.type === 'money') {
            const sum = Math.round(rows.reduce((s, x) => s + Number(x[c.key] || 0), 0) * 100) / 100;
            expect([r.id, c.key, (res.totals as Record<string, number>)[c.key]]).toEqual([r.id, c.key, sum]);
          }
        }
      }
    }
    expect((await t.call('reports.run', a.tech, { report: 'ALL_ORDERS' })).status).toBe(403);
    const x = await ok(t.call('reports.export', acct, { report: 'ISSUED', period: 'monthly', format: 'xlsx' }));
    expect(String(x.fileName)).toMatch(/^issued-\d{8}\.xlsx$/);
  });

  it('user management: delete only when safe; history -> deactivate; never yourself; Auth user removed', async () => {
    await q(`insert into public.app_users (id, full_name, phone, role, vendor_id, status) values ('USR-00091', 'Spare Account', '+97430000091', 'VENDOR_STAFF', 'VND-009', 'ACTIVE') on conflict do nothing`);
    await t.tokenFor('USR-00091'); // has an Auth user
    expect((await t.call('admin.userLifecycle', a.finance, { userId: 'USR-00091', op: 'DELETE', confirm: 'USR-00091' }, idemKey())).status).toBe(403);
    expect((await t.call('admin.userLifecycle', a.sa, { userId: 'USR-00091', op: 'DELETE' }, idemKey())).status).toBe(422); // confirmation
    const authId = (await q(`select auth_user_id from public.app_users where id = 'USR-00091'`)).rows[0].auth_user_id;
    await ok(t.call('admin.userLifecycle', a.sa, { userId: 'USR-00091', op: 'DELETE', confirm: 'USR-00091' }, idemKey()));
    expect((await q(`select 1 from public.app_users where id = 'USR-00091'`)).rowCount).toBe(0);
    expect((await q('select 1 from auth.users where id = $1', [authId])).rowCount).toBe(0);
    expect((await q(`select 1 from public.audit_logs where action = 'STAFF_DELETED' and object_id = 'USR-00091'`)).rowCount).toBe(1);
    // USR-00082 issued payouts: deletion refused, deactivation offered and works (sessions revoked).
    const chk = await ok(t.call('admin.userDeletionCheck', a.sa, { userId: 'USR-00082' }));
    expect(chk.canDelete).toBe(false);
    const del = await t.call('admin.userLifecycle', a.sa, { userId: 'USR-00082', op: 'DELETE', confirm: 'USR-00082' }, idemKey());
    expect(del.status).toBe(422);
    expect(del.body.canDeactivate).toBe(true);
    await ok(t.call('admin.userLifecycle', a.sa, { userId: 'USR-00082', op: 'DEACTIVATE', reason: 'left' }, idemKey()));
    expect((await t.call('orders.list', crfStaff, {})).status).toBe(401);
    await ok(t.call('admin.userLifecycle', a.sa, { userId: 'USR-00082', op: 'REACTIVATE' }, idemKey()));
    // Yourself: refused.
    expect((await ok(t.call('admin.userDeletionCheck', a.sa, { userId: 'USR-00001' }))).canDelete).toBe(false);
  });
});
