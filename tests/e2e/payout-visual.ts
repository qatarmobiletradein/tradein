/**
 * Visual QA of the 2026-12-05 payout update in headless Chromium, on the real web build and the
 * real API (throwaway PostgreSQL, test SMS, Supabase Auth stub). Signs in as each role, opens every
 * affected screen, takes screenshots (desktop + mobile), exercises the actionable notification,
 * the issue dialogs, redemption and the print preview, and renders each document type to PDF.
 *
 * Run: bash tests/scripts/with-local-postgres.sh tsx tests/e2e/payout-visual.ts
 * Output: tests/e2e/artifacts/payout/*.png and tests/e2e/artifacts/payout/samples/*.{pdf,xlsx,csv}
 */
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { setup } from '../helpers/global-setup.js';
import { createTestApp, idemKey, makeImei, GOOD_ANSWERS, type TestApp } from '../helpers/app.js';
import { RECEIPT_PDF, accountant, actors, inspectAndOffer, ok } from '../helpers/flow.js';

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const { chromium } = require(process.env.QM_PLAYWRIGHT ?? '/opt/npm-tools/node_modules/playwright') as { chromium: { launch(): Promise<Any> } };
const OUT = 'tests/e2e/artifacts/payout';
const SAMPLES = `${OUT}/samples`;
const results: string[] = [];
const errors: string[] = [];

async function main() {
  await setup();
  mkdirSync(SAMPLES, { recursive: true });
  const web = createServer();
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', () => r()));
  const webOrigin = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
  const t: TestApp = await createTestApp({ CORS_ALLOWED_ORIGINS: webOrigin, STAFF_SIGN_IN: 'phone' });
  await t.app.listen({ host: '127.0.0.1', port: 0 });
  const apiBase = `http://127.0.0.1:${(t.app.server.address() as AddressInfo).port}`;
  execFileSync('node', ['apps/web/build.mjs'], { env: { ...process.env, QM_API_BASE: apiBase, QM_TRANSPORT: 'railway', QM_ENVIRONMENT_LABEL: 'TEST', QM_STAFF_SIGN_IN: 'phone', QM_CUSTOMER_SIGN_IN: 'code' }, stdio: 'pipe' });
  const html = readFileSync('dist/web/index.html');
  web.on('request', (req, res) => {
    const m = /^\/vendor\/([a-z0-9.-]+\.min\.js)$/.exec(req.url ?? '');
    if (m) { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(readFileSync(`apps/web/vendor/${m[1]}`)); return; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html);
  });

  const q = (sql: string, args: unknown[] = []) => t.deps.pool.query(sql, args);
  const a = await actors(t);
  const acct = await accountant(t, 'USR-00070', '+97430000070');
  // Representative names in this throwaway database.
  await q(`update public.vendors set name = 'Qatar Mobile' where id = 'VND-001'`);
  await q(`update public.branches set name = 'Bin Mahmoud' where id = 'BR-0001'`);
  await q(`update public.customers set full_name = 'Mohammed Al-Kuwari' where id = 'CUS-00001'`);
  await q(`insert into public.vendors (id, name, code, default_commission_rate, status) values ('VND-009', 'Carrefour', 'CAR', 0.05, 'ACTIVE') on conflict do nothing`);
  await q(`insert into public.branches (id, vendor_id, name, active) values ('BR-0099', 'VND-009', 'City Center', true), ('BR-0098', 'VND-009', 'Villaggio', true) on conflict do nothing`);
  await q(`insert into public.app_users (id, full_name, phone, role, vendor_id, status) values ('USR-00081', 'Carrefour Partner Admin', '+97430000081', 'VENDOR_ADMIN', 'VND-009', 'ACTIVE') on conflict do nothing`);
  await q(`insert into public.app_users (id, full_name, phone, role, vendor_id, branch_id, status) values ('USR-00082', 'Aisha Rahman', '+97430000082', 'VENDOR_STAFF', 'VND-009', 'BR-0099', 'ACTIVE') on conflict do nothing`);
  await q(`insert into public.app_users (id, full_name, phone, role, vendor_id, status) values ('USR-00090', 'Former Employee', '+97430000090', 'VENDOR_STAFF', 'VND-009', 'ACTIVE') on conflict do nothing`);
  const crfAdmin = await t.tokenFor('USR-00081'); const crfStaff = await t.tokenFor('USR-00082');
  for (const [v, m] of [['VND-001', 'QM_VOUCHER'], ['VND-001', 'CASH'], ['VND-009', 'CARREFOUR_CLUB_CREDIT'], ['VND-009', 'EXTERNAL_VOUCHER']]) {
    await ok(t.call('admin.savePayoutMethod', a.sa, { vendorId: v, method: m, enabled: true }, idemKey()));
  }
  await ok(t.call('admin.saveSettlementMode', a.sa, { vendorId: 'VND-001', settlementMode: 'INTERNAL' }, idemKey()));

  const make = async (vendorId: string, branchId: string, method: string | null, stage: 'offer' | 'received') => {
    const imei = makeImei();
    const sub = await ok(t.call('customer.submitTradeIn', a.customer, { vendorId, branchId, variantId: 'VAR-000001', colorId: 'CLR-000001', imei, conditionAnswers: GOOD_ANSWERS }, idemKey()));
    const id = String(sub.tradeInId);
    await inspectAndOffer(t, a.tech, id, imei);
    if (stage === 'offer') return id;
    await ok(t.call('customer.acceptOffer', a.customer, { tradeInId: id, payoutMethod: method }, idemKey()));
    await ok(t.call('tech.receiveDevice', a.tech, { tradeInId: id }, idemKey()));
    return id;
  };
  const tQm = await make('VND-001', 'BR-0001', 'QM_VOUCHER', 'received');
  const vQm = await ok(t.call('vendor.issuePayout', a.mgrMall, { tradeInId: tQm }, idemKey()));
  const tCash = await make('VND-001', 'BR-0001', 'CASH', 'received');
  await ok(t.call('vendor.issuePayout', a.mgrMall, { tradeInId: tCash, cashHandedOver: true }, idemKey()));
  const tQmReady = await make('VND-001', 'BR-0001', 'QM_VOUCHER', 'received');
  const tCarReady = await make('VND-009', 'BR-0099', 'CARREFOUR_CLUB_CREDIT', 'received');
  const tCarPaid = await make('VND-009', 'BR-0099', 'CARREFOUR_CLUB_CREDIT', 'received');
  await ok(t.call('vendor.issuePayout', crfStaff, { tradeInId: tCarPaid, externalReference: 'CLUB-778812', remarks: 'Credited at customer service desk' }, idemKey()));
  await ok(t.call('customer.confirmReceipt', a.customer, { tradeInId: tCarPaid, confirm: true }, idemKey()));
  await ok(t.call('admin.approveTradeIn', a.sa, { tradeInId: tCarPaid, decision: 'APPROVE' }, idemKey())).catch(() => undefined);
  const paid = await ok(t.call('finance.recordPayment', acct, { vendorId: 'VND-009', tradeInIds: [tCarPaid], paymentReference: 'QNB-TRF-2026-1205', receipt: RECEIPT_PDF }, idemKey()));
  await ok(t.call('vendor.confirmFunds', crfAdmin, { paymentId: paid.paymentId }, idemKey()));
  const tCarIssue = await make('VND-009', 'BR-0099', 'EXTERNAL_VOUCHER', 'received');
  await ok(t.call('vendor.issuePayout', crfStaff, { tradeInId: tCarIssue, externalReference: 'EV-55120' }, idemKey()));
  await ok(t.call('customer.reportNotReceived', a.customer, { tradeInId: tCarIssue, details: 'I did not get the voucher SMS from Carrefour.' }, idemKey()));
  const tCarPending = await make('VND-009', 'BR-0098', 'CARREFOUR_CLUB_CREDIT', 'received');
  await ok(t.call('vendor.issuePayout', crfAdmin, { tradeInId: tCarPending, externalReference: 'CLUB-778990' }, idemKey()));
  const tOffer = await make('VND-001', 'BR-0001', null, 'offer');
  await make('VND-009', 'BR-0098', null, 'offer');
  const qmToken = (await q('select qr_token from public.vouchers where id = $1', [vQm.voucherId])).rows[0].qr_token as string;

  const browser = await chromium.launch();
  const lastSent: Record<string, number> = {};
  const open = async (phone: string, label: string, mobile = false) => {
    const wait = (lastSent[phone] ?? 0) + 65_000 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait)); // the OTP resend cooldown
    lastSent[phone] = Date.now();
    const ctx = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true }
      : { viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    await ctx.addInitScript('window.QM_DOC_ORIGIN = "https://qmtradein.com";');
    const p = await ctx.newPage();
    p.on('pageerror', (e: Error) => errors.push(`${label}: ${e.message}`));
    p.on('console', (m: Any) => { if (m.type() === 'error' && !/favicon|status of 4\d\d/.test(m.text())) errors.push(`${label} console: ${m.text()}`); });
    await p.goto(`${webOrigin}/?signin`);
    await p.locator('input[type=tel]').first().fill(phone.slice(4));
    await p.getByRole('button', { name: 'Send code' }).click();
    await p.locator('input.code-input').waitFor({ timeout: 10_000 }).catch(async (e: Error) => { await p.screenshot({ path: `${OUT}/debug-${label}.png` }); throw e; });
    await p.locator('input.code-input').fill(t.sms.lastCodeFor(phone)!);
    await p.getByRole('button', { name: 'Sign in' }).click({ timeout: 1500 }).catch(() => undefined);
    await p.locator('aside.sidebar, .cx').first().waitFor({ timeout: 15_000 });
    await p.waitForTimeout(800);
    return { p, ctx };
  };
  const shot = async (p: Any, name: string, full = false) => { await p.waitForTimeout(500); await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: full }); };
  const go = async (p: Any, page: string, sel: string) => { await p.evaluate(`QM.go(${JSON.stringify(page)})`); await p.locator(sel).first().waitFor({ timeout: 10_000 }); await p.waitForTimeout(600); };
  const pdfOfPreview = async (p: Any, file: string) => {
    await p.locator('#qmdoc-overlay .qmdoc-page').first().waitFor({ timeout: 10_000 });
    await p.waitForTimeout(400);
    await p.evaluate(`(() => { const land = document.querySelector('#qmdoc-overlay .qmdoc-root').getAttribute('data-landscape') === '1';
      let s = document.getElementById('qmdoc-pagecss'); if (!s) { s = document.createElement('style'); s.id = 'qmdoc-pagecss'; document.head.appendChild(s); }
      const flow = document.querySelector('#qmdoc-overlay .qmdoc-root').getAttribute('data-flow') === '1';
      s.textContent = '@page{size:A4 ' + (land ? 'landscape' : 'portrait') + ';margin:' + (flow ? '12mm 0 14mm' : '0') + '}'; document.body.classList.add('qmdoc-printing'); })()`);
    await p.pdf({ path: `${SAMPLES}/${file}`, printBackground: true, preferCSSPageSize: true });
    await p.evaluate(`document.body.classList.remove('qmdoc-printing')`);
  };
  const closeDoc = (p: Any) => p.evaluate('QMDocs.close()');
  const doc = async (p: Any, action: string, params: Record<string, unknown>, png: string, pdf: string) => {
    await p.evaluate(`QM.openDocument(${JSON.stringify(action)}, ${JSON.stringify(params)})`);
    await p.locator('#qmdoc-overlay .qmdoc-page').first().waitFor({ timeout: 10_000 });
    await shot(p, png);
    await pdfOfPreview(p, pdf);
    await closeDoc(p);
  };

  try {
    // ---------- customer (desktop)
    let s = await open('+97430000010', 'customer');
    await shot(s.p, '01-customer-home-confirm-banner');
    await s.p.evaluate(`void QM.call("customer.acceptOffer", { tradeInId: ${JSON.stringify(tOffer)} })`);
    await s.p.locator('.qmp-pick').waitFor({ timeout: 10_000 });
    await shot(s.p, '02-customer-choose-payout-method');
    await s.p.locator('.modal button:has-text("Cancel"), .modal .btn.secondary').first().click().catch(() => undefined);
    await s.p.waitForTimeout(400);
    await s.p.evaluate('cxNotifications()');
    await s.p.locator('[data-qm="payout-notification"]').first().waitFor({ timeout: 10_000 });
    await shot(s.p, '03-customer-actionable-notifications');
    const qmCard = s.p.locator('[data-qm="payout-notification"]', { hasText: String(vQm.voucherNumber) }).first();
    await qmCard.locator('[data-qm="ack-open"]').click();
    await shot(s.p, '04-customer-confirm-receipt-dialog');
    await qmCard.locator('[data-qm="ack-check"]').check();
    await qmCard.locator('[data-qm="ack-confirm"]').click();
    await s.p.locator('[data-qm="payout-notification"].qmp-confirmed').first().waitFor({ timeout: 10_000 });
    await shot(s.p, '05-customer-trade-in-completed');
    const st = (await q('select status, customer_ack_status from public.trade_ins where id = $1', [tQm])).rows[0];
    results.push(`${st.customer_ack_status === 'CONFIRMED' && st.status === 'CLOSED' ? 'PASS' : 'FAIL'} customer confirmed receipt inside the notification (${st.customer_ack_status}, ${st.status})`);
    // Download PDF through the browser (html2pdf) and check it is a PDF.
    const dl = s.p.waitForEvent('download', { timeout: 30_000 });
    await qmCard.locator('button:has-text("Download PDF")').click();
    const d = await dl; await d.saveAs(`${SAMPLES}/browser-download-voucher.pdf`);
    const head = readFileSync(`${SAMPLES}/browser-download-voucher.pdf`).subarray(0, 5).toString();
    results.push(`${head === '%PDF-' ? 'PASS' : 'FAIL'} "Download PDF" in the notification produced a PDF in the browser`);
    await closeDoc(s.p);
    await s.p.locator('.modal button:has-text("Close")').first().click().catch(() => undefined);
    await doc(s.p, 'customer.document', { tradeInId: tQm }, '06-voucher-print-preview', 'B-qatar-mobile-digital-voucher.pdf');
    await s.ctx.close();

    // ---------- customer (mobile)
    s = await open('+97430000010', 'customer-mobile', true);
    await s.p.evaluate('cxNotifications()');
    await s.p.locator('[data-qm="payout-notification"]').first().waitFor({ timeout: 10_000 });
    await shot(s.p, '07-mobile-customer-notifications');
    await s.ctx.close();

    // ---------- Qatar Mobile branch manager
    s = await open('+97430000005', 'qm-branch');
    await go(s.p, 'v-orders', '[data-qm="orders-page"] table');
    await shot(s.p, '08-qm-orders');
    await s.p.evaluate(`issueVoucher({ tradeInId: ${JSON.stringify(tQmReady)}, currency: 'QAR' })`);
    await s.p.locator('[data-qm="issue-method"]').waitFor({ timeout: 10_000 });
    await shot(s.p, '09-qm-issue-voucher');
    await s.p.locator('[data-qm="issue-method"]').selectOption('CASH');
    await shot(s.p, '10-qm-issue-cash');
    await s.p.locator('[data-qm="issue-method"]').selectOption('QM_VOUCHER');
    await s.p.locator('.modal button:has-text("Generate voucher")').click();
    await s.p.locator('.modal:has-text("Print document")').waitFor({ timeout: 10_000 });
    await shot(s.p, '11-qm-voucher-generated');
    await s.p.locator('.modal button:has-text("Close")').last().click();
    await go(s.p, 'v-redeem', '[data-qm="redeem-input"]');
    await s.p.locator('[data-qm="redeem-input"]').fill(`https://qmtradein.com/?verify=${qmToken}`);
    await s.p.locator('[data-qm="redeem-verify"]').click();
    await s.p.locator('[data-qm="redeem-ref"]').waitFor({ timeout: 10_000 });
    await shot(s.p, '12-qm-redeem-verify');
    await s.p.locator('[data-qm="redeem-ref"]').fill('POS-BM-004512');
    await s.p.locator('[data-qm="redeem-go"]').click();
    await s.p.locator('.modal button:has-text("Redeem")').last().click();
    await s.p.locator('.qmp-vcard.qmp-redeemed').waitFor({ timeout: 10_000 });
    await shot(s.p, '13-qm-redeemed');
    const rv = (await q('select redemption_status from public.vouchers where id = $1', [vQm.voucherId])).rows[0];
    results.push(`${rv.redemption_status === 'REDEEMED' ? 'PASS' : 'FAIL'} voucher verified from its QR URL and redeemed once by branch staff`);
    await doc(s.p, 'docs.get', { type: 'ORDER', id: tQm }, '14-order-print-preview', 'A-trade-in-order.pdf');
    await doc(s.p, 'docs.get', { type: 'EVALUATION', id: tQm }, '15-evaluation-report', 'E-technical-evaluation-report.pdf');
    await doc(s.p, 'docs.get', { type: 'PAYOUT', id: tCash }, '16-cash-receipt', 'D-cash-payment-receipt.pdf');
    await s.ctx.close();

    // ---------- Carrefour employee
    s = await open('+97430000082', 'carrefour-staff');
    await go(s.p, 'v-orders', '[data-qm="orders-page"] table');
    await s.p.locator('[data-qm="orders-issuance"]').selectOption('READY_TO_ISSUE');
    await s.p.locator('[data-qm="orders-apply"]').click();
    await s.p.waitForTimeout(800);
    await shot(s.p, '17-carrefour-orders-ready-to-issue');
    await s.p.evaluate(`issueVoucher({ tradeInId: ${JSON.stringify(tCarReady)}, currency: 'QAR' })`);
    await s.p.locator('[data-qm="issue-extref"]').waitFor({ timeout: 10_000 });
    await s.p.locator('[data-qm="issue-extref"]').fill('CLUB-779004');
    await s.p.locator('[data-qm="issue-remarks"]').fill('Credited via Carrefour MY CLUB back office');
    await s.p.locator('[data-qm="issue-confirm"]').check();
    await shot(s.p, '18-carrefour-confirm-credit-issued');
    await s.p.locator('.modal button:has-text("Confirm Credit / Voucher Issued")').click();
    await s.p.locator('.modal:has-text("Print document")').waitFor({ timeout: 10_000 });
    await s.p.locator('.modal button:has-text("Close")').last().click();
    const cr = (await q('select v.issued_by, v.external_reference from public.trade_ins t join public.vouchers v on v.id = t.voucher_id where t.id = $1', [tCarReady])).rows[0];
    results.push(`${cr?.issued_by === 'USR-00082' && cr?.external_reference === 'CLUB-779004' ? 'PASS' : 'FAIL'} Carrefour employee confirmed the CLUB credit with the external reference`);
    await doc(s.p, 'docs.get', { type: 'PAYOUT', id: tCarPaid }, '19-carrefour-confirmation', 'C-carrefour-credit-confirmation.pdf');
    await go(s.p, 'v-issues', '[data-qm="issues-page"]');
    await shot(s.p, '20-carrefour-payout-issues');
    await s.ctx.close();

    // ---------- Super Admin
    s = await open('+97430000001', 'super-admin');
    await go(s.p, 'a-payouts', '[data-qm="payout-config"]');
    await shot(s.p, '21-admin-payout-methods', true);
    await s.p.locator('[data-qm="method-VND-001-CASH"]').uncheck();
    await s.p.locator('.modal button:has-text("Disable")').last().click();
    await s.p.waitForTimeout(800);
    const cash = (await q(`select enabled from public.vendor_payout_methods where vendor_id = 'VND-001' and method = 'CASH'`)).rows[0];
    results.push(`${cash.enabled === false ? 'PASS' : 'FAIL'} Super Admin disabled Cash Payment for Qatar Mobile from the settings screen`);
    await ok(t.call('admin.savePayoutMethod', a.sa, { vendorId: 'VND-001', method: 'CASH', enabled: true }, idemKey()));
    await go(s.p, 'a-users', '[data-qm="users-page"] table');
    await shot(s.p, '22-admin-user-management');
    await s.p.locator('tr:has-text("Former Employee") [data-qm="user-delete"]').click();
    await s.p.locator('[data-qm="user-delete-confirm"]').waitFor({ timeout: 10_000 });
    await shot(s.p, '23-admin-delete-user-dialog');
    await s.p.locator('.modal button:has-text("Cancel")').last().click();
    await go(s.p, 'a-orders', '[data-qm="orders-page"] table');
    await s.p.locator('[data-qm="orders-select-page"]').check();
    await s.p.waitForTimeout(800);
    await shot(s.p, '24-admin-orders-bulk-selection');
    await s.p.locator('[data-qm="orders-print-each"]').click();
    await s.p.locator('#qmdoc-overlay .qmdoc-page').nth(1).waitFor({ timeout: 15_000 });
    await shot(s.p, '25-bulk-print-separate-documents');
    await pdfOfPreview(s.p, 'A-trade-in-orders-bulk-one-per-page.pdf');
    await closeDoc(s.p);
    await s.p.locator('[data-qm="orders-consolidated"]').click();
    await s.p.locator('#qmdoc-overlay .qmdoc-page').first().waitFor({ timeout: 15_000 });
    await pdfOfPreview(s.p, 'G-consolidated-order-list.pdf');
    await closeDoc(s.p);
    await go(s.p, 'a-rpt', '[data-qm="reports-page"]');
    await s.p.locator('[data-qm="report-type"]').selectOption('MONTHLY_SETTLEMENT');
    await s.p.locator('[data-qm="report-run"]').click();
    await s.p.waitForTimeout(1200);
    await shot(s.p, '26-admin-reports-monthly-settlement', true);
    await s.p.locator('[data-qm="report-print"]').click();
    await s.p.locator('#qmdoc-overlay .qmdoc-page').first().waitFor({ timeout: 10_000 });
    await shot(s.p, '27-report-print-preview');
    await pdfOfPreview(s.p, 'G-monthly-settlement-report.pdf');
    await closeDoc(s.p);
    const month = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 7);
    await doc(s.p, 'docs.get', { type: 'SETTLEMENT', vendorId: 'VND-009', month }, '28-monthly-settlement-statement', 'F-monthly-settlement-statement.pdf');
    await s.ctx.close();

    // Excel / CSV samples straight from the API
    for (const [rep, fmt] of [['ALL_ORDERS', 'xlsx'], ['MONTHLY_SETTLEMENT', 'xlsx'], ['ISSUED', 'csv'], ['BRANCH_PERFORMANCE', 'xlsx']]) {
      const x = await ok(t.call('reports.export', a.sa, { report: rep, period: 'yearly', format: fmt }));
      writeFileSync(`${SAMPLES}/${String(x.fileName)}`, Buffer.from(String(x.base64), 'base64'));
    }
    const ox = await ok(t.call('orders.export', a.sa, { format: 'xlsx' }));
    writeFileSync(`${SAMPLES}/${String(ox.fileName)}`, Buffer.from(String(ox.base64), 'base64'));

    // ---------- technician, accountant, public QR page, mobile vendor
    s = await open('+97430000003', 'technician');
    await go(s.p, 't-ack', 'table');
    await shot(s.p, '29-technician-awaiting-customer');
    await s.ctx.close();
    s = await open('+97430000070', 'accountant');
    await go(s.p, 'f-rpt', '[data-qm="reports-page"]');
    await s.p.waitForTimeout(1000);
    await shot(s.p, '30-accountant-reports');
    await s.ctx.close();
    const pub = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })).newPage();
    pub.on('pageerror', (e: Error) => errors.push(`public: ${e.message}`));
    await pub.goto(`${webOrigin}/?verify=${qmToken}`);
    await pub.locator('.qmv-num').waitFor({ timeout: 10_000 });
    await pub.waitForTimeout(400);
    await pub.screenshot({ path: `${OUT}/31-public-qr-verification.png` });
    const pubText = await pub.locator('#qm-verify').innerText();
    results.push(`${/Already redeemed/.test(pubText) && !/Al-Kuwari|3000/.test(pubText) ? 'PASS' : 'FAIL'} public QR page shows the voucher state without customer data`);
    s = await open('+97430000081', 'carrefour-admin-mobile', true);
    await go(s.p, 'v-orders', '[data-qm="orders-page"] table');
    await shot(s.p, '32-mobile-vendor-orders');
    await s.ctx.close();
  } finally {
    await browser.close();
    await t.close();
    web.close();
  }
  for (const r of results) console.log(r);
  if (errors.length) { console.log('BROWSER ERRORS:'); for (const e of errors) console.log(`  ${e}`); process.exitCode = 1; }
  if (results.some((r) => r.startsWith('FAIL'))) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });
