/**
 * The kiosk (Kiosk Management System, phase 1, 2026-12-17), against a throwaway local API:
 *   - /kiosk shows the kiosk sign-in (staff only: no website, no way to customer sign-in);
 *   - the kiosk admin signs in with a username and a password and lands on the kiosk home (three services);
 *   - Trade-in: register the walk-in customer by mobile number, enter the device (no customer questions, no shop or
 *     branch), inspect it on the technician's screen with the staff member's name (photographs required), the
 *     customer approves at the counter (the admin lowers the value with a reason); the device is received, the
 *     technical report and the receipt open for printing, no owner approval;
 *   - Kiosk staff: the admin adds a kiosk agent and sets the password; the agent signs in and has no staff screen;
 *   - the home list shows it; every width from a phone to a desktop has no sideways scroll; sign-out returns to
 *     the kiosk sign-in.
 *
 *   QM_PLAYWRIGHT=playwright bash tests/scripts/with-local-postgres.sh npx tsx tests/e2e/kiosk-smoke.ts
 */
import { execFileSync } from 'node:child_process';
import ExcelJS from 'exceljs';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { setup } from '../helpers/global-setup.js';
import { createTestApp, idemKey } from '../helpers/app.js';

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = require(process.env.QM_PLAYWRIGHT ?? '/opt/npm-tools/node_modules/playwright') as any;
const results: string[] = [];
const errors: string[] = [];
const OUT = 'tests/e2e/artifacts/kiosk';
const check = (okay: boolean, what: string) => { results.push(`${okay ? 'PASS' : 'FAIL'} ${what}`); };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const dumps: { name: string; html: string }[] = [];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const dump = async (pg: any, tag: string, name: string) => { dumps.push({ name, html: String(await pg.locator(`[data-qm="${tag}"] iframe`).getAttribute('srcdoc')) }); };
const PW = 'Kiosk-Counter-2026';

async function main() {
  await setup();
  mkdirSync(OUT, { recursive: true });
  const web = createServer();
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', () => r()));
  const webOrigin = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
  const t = await createTestApp({ CORS_ALLOWED_ORIGINS: webOrigin, STAFF_SIGN_IN: 'both', CUSTOMER_SIGN_IN: 'password' });
  await t.app.listen({ host: '127.0.0.1', port: 0 });
  const apiBase = `http://127.0.0.1:${(t.app.server.address() as AddressInfo).port}`;
  execFileSync('node', ['apps/web/build.mjs'], { env: { ...process.env, QM_API_BASE: apiBase, QM_TRANSPORT: 'railway', QM_ENVIRONMENT_LABEL: 'TEST', QM_STAFF_SIGN_IN: 'both', QM_CUSTOMER_SIGN_IN: 'password' }, stdio: 'pipe' });
  const page = readFileSync('dist/web/index.html');
  web.on('request', (req, res) => {
    const m = /^\/vendor\/([a-z0-9.-]+\.min\.js)$/.exec(req.url ?? '');
    if (m) { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(readFileSync(`apps/web/vendor/${m[1]}`)); return; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(page);
  });

  // The owner places a kiosk agent at a store branch and sets the password (as in User management).
  let sa = await t.tokenFor('USR-00001');
  const made = await t.call('admin.updateStaff', sa, { mode: 'CREATE', phone: '55000611', fullName: 'Ahmed Hassan', role: 'STORE_MANAGER', username: 'kiosk.admin' }, idemKey());
  const agentId = String(made.body.userId);
  const set = await t.call('admin.setStaffPassword', sa, { userId: agentId, password: PW });
  check(made.status === 200 && set.status === 200, `the owner adds the store manager and sets the password (${made.status}/${set.status})`);
  // The demo partner is a Carrefour kiosk: its documents carry the Carrefour acknowledgement; MY CLUB credit only.
  await t.deps.pool.query(`update public.vendors set name = 'Carrefour' where id = 'VND-001'`);
  await t.deps.pool.query(`update public.branches set name = 'City Center' where id = 'BR-0001'`);
  await t.deps.pool.query(`delete from public.vendor_payout_methods where vendor_id = 'VND-001'`);
  await t.deps.pool.query(`insert into public.vendor_payout_methods (vendor_id, method, enabled, display_order, updated_by) values ('VND-001', 'CARREFOUR_CLUB_CREDIT', true, 1, 'test')`);

  // QM_FAKE_CAMERA=<file.y4m> (a video of the IMEI barcode): the camera scanner is tested end to end.
  const cam = process.env.QM_FAKE_CAMERA;
  const browser = await chromium.launch(cam ? { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${cam}`] } : {});
  try {
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 }, ...(cam ? { permissions: ['camera'] } : {}) });
    const p = await ctx.newPage();
    p.on('pageerror', (e: Error) => errors.push(e.message));
    p.on('console', (m: { type(): string; text(): string }) => { if (m.type() === 'error' && !/favicon|status of 4\d\d/.test(m.text())) errors.push(m.text()); });
    const calls: string[] = [];
    p.on('request', (r: { url(): string }) => { const u = r.url(); if (u.includes('/v1/actions/')) calls.push(u.split('/v1/actions/')[1]!); });

    await p.goto(`${webOrigin}/kiosk`);
    await p.locator('[data-qm="kiosk-signin"] [data-qm="staff-login-id"]').waitFor({ timeout: 10_000 });
    check(await p.locator('[data-qm="website"]').count() === 0, '/kiosk: no website');
    check(await p.getByText('Back to customer sign-in').count() === 0, '/kiosk: no way to customer sign-in');
    await p.screenshot({ path: `${OUT}/signin.png` });

    await p.locator('[data-qm="staff-login-id"]').fill('kiosk.admin');
    await p.locator('input[type=password]').fill(PW);
    await p.getByRole('button', { name: 'Sign in' }).click();
    // A store manager covers every branch: they choose where they are working first.
    await p.locator('[data-qm="branch-list"]').waitFor({ timeout: 10_000 });
    await p.screenshot({ path: `${OUT}/choose-branch.png` });
    await p.getByRole('button', { name: 'Carrefour – City Center' }).click();
    await p.locator('[data-qm="kiosk-tradein"]').waitFor({ timeout: 10_000 });
    await p.locator('.kq-place b', { hasText: 'City Center' } as never).waitFor({ timeout: 10_000 });
    const tiles = await p.locator('.kq-tile').count();
    check(tiles === 5, `the kiosk home shows the five tiles (${tiles})`);
    await p.screenshot({ path: `${OUT}/home.png` });

    await p.locator('[data-qm="kiosk-tradein"]').click();
    await p.locator('[data-qm="kiosk-phone"]').fill('70708820');
    await p.locator('[data-qm="kiosk-find"]').click();
    await p.locator('[data-qm="kiosk-name"]').waitFor({ timeout: 10_000 });
    await p.screenshot({ path: `${OUT}/customer.png` });
    await p.locator('[data-qm="kiosk-name"]').fill('Hudifah Elfagih');
    await p.locator('[data-qm="kiosk-register"]').click();
    await p.locator('#flow').waitFor({ timeout: 10_000 });

    // The device screens only (no customer questions, no estimate, no shop or branch), then "Start inspection".
    let ready = false; let sawShop = false; let sawQuestions = false; let sawModelManual = false; let modelManualText = '';
    for (let i = 0; i < 50 && !ready; i++) {
      await p.waitForTimeout(250);
      const s = await p.evaluate(`(() => {
        const f = document.querySelector('#flow');
        const h = (f.querySelector('h2, .cx-h, h1') || {}).textContent || '';
        return { h, ready: !!document.querySelector('[data-qm=kiosk-start]'), imei: !!f.querySelector('input.imei-input'),
          choices: f.querySelectorAll('.cx-choice, .cx-pills button, .cx-tile').length,
          on: f.querySelectorAll('.cx-choice.on, .cx-pills button.on, .cx-tile.on, .cx-pills button[aria-pressed=true]').length,
          cont: (() => { const c = [...f.querySelectorAll('.cx-cta:not(.back)')].find(b => !b.disabled && /Continue|See|Next|Get/i.test(b.textContent)); return c ? c.textContent.trim() : ''; })() };
      })()`) as { h: string; ready: boolean; imei: boolean; choices: number; on: number; cont: string };
      if (/which shop|branch\?/i.test(s.h)) sawShop = true;
      if (/condition|scratch|screen|battery/i.test(s.h)) sawQuestions = true;
      if (s.ready) { ready = true; break; }
      if (/model/i.test(s.h) && !sawModelManual) {
        sawModelManual = true;
        await p.locator('#flow input[type=search]').fill('Phone 9');
        modelManualText = (await p.locator('#flow [data-qm="kiosk-model-manual"]').textContent()) ?? '';
        await p.locator('#flow input[type=search]').fill('');
        await p.waitForTimeout(150);
        continue;
      }
      if (s.imei && !s.cont) {
        const manual = p.locator('#flow .qm-imei-choice button').first();
        if (await manual.isVisible()) await manual.click();
        await p.locator('#flow input.imei-input').fill('490154203237518');
        await p.locator('#flow [data-qm=imei-confirm]').click();
        continue;
      } else if (s.choices && !s.on) {
        await p.locator('#flow .cx-choice, #flow .cx-pills button, #flow .cx-tile').first().click();
        continue;
      }
      if (s.cont) await p.locator('#flow .cx-cta:not(.back)', { hasText: s.cont }).first().click();
    }
    check(ready, 'the staff member enters the device and reaches "Start inspection"');
    check(/Not in the list/.test(modelManualText) && /Phone 9/.test(modelManualText), `the model list offers the device by hand while searching (${modelManualText})`);
    check(!sawShop && !sawQuestions, 'no shop, branch or customer questions at the kiosk');
    check(!calls.includes('public.estimate') && !calls.includes('customer.estimate'), 'no estimate before the inspection');
    await p.screenshot({ path: `${OUT}/start.png`, fullPage: true });

    // The technician's inspection screen, with the staff member's name; the IMEI typed from the device is confirmed.
    // QID / passport and consent are required (Repair Acknowledgement, clause 08).
    await p.locator('[data-qm="kiosk-start"] .cx-cta:not(.back), [data-qm="kiosk-start"] .btn:not(.back)').first().click();
    await p.locator('.kq-msg .notice', { hasText: 'QID or passport' } as never).first().waitFor({ timeout: 10_000 });
    check(true, 'a trade-in without the QID / passport is refused on screen');
    await p.locator('[data-qm="kiosk-id-document"]').fill('28763400123');
    await p.locator('[data-qm="kiosk-consent-box"]').check();
    await p.locator('[data-qm="kiosk-start"] .cx-cta:not(.back), [data-qm="kiosk-start"] .btn:not(.back)').first().click();
    await p.locator('[data-qm="kiosk-inspection"] .answer').first().waitFor({ timeout: 15_000 });
    check(await p.getByText('Inspected by Ahmed Hassan').count() > 0, 'the inspection shows the staff member\'s name');
    await p.waitForTimeout(500);
    const imeiOk = (await t.deps.pool.query(`select i.imei_match from public.inspections i join public.trade_ins t on t.id = i.trade_in_id join public.customers c on c.id = t.customer_id where c.phone like '%70708820'`)).rows[0]?.imei_match;
    check(imeiOk === true, 'the IMEI typed from the device is confirmed on the inspection');
    await p.evaluate(`[...document.querySelectorAll('#content .answer')].forEach((r) => { const b = r.querySelector('.seg button'); if (b) b.click(); })`);
    const bat = p.locator('#content .answer input[type=number]').first();
    if (await bat.count()) { await bat.fill('95'); await bat.dispatchEvent('change'); }
    await p.screenshot({ path: `${OUT}/inspection.png`, fullPage: true });
    // Finishing without photographs is refused: the staff member is also the receiver.
    await p.waitForTimeout(1200);
    await p.getByRole('button', { name: 'Review and complete' }).click();
    await p.getByRole('button', { name: 'Finish inspection' }).click();
    await p.locator('.toast, .notice.danger', { hasText: 'photographs' } as never).first().waitFor({ timeout: 10_000 });
    check(true, 'finishing without photographs is refused');
    const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await p.locator('#content input[type=file]').first().setInputFiles([0, 1].map((n) => ({ name: `p${n}.png`, mimeType: 'image/png', buffer: PNG1 })));
    await p.waitForTimeout(2000);
    const photos = (await t.deps.pool.query(`select count(*)::int as n from public.inspection_photos ph join public.trade_ins t on t.inspection_id = ph.inspection_id join public.customers c on c.id = t.customer_id where c.phone like '%70708820'`)).rows[0].n;
    check(photos >= 2, `the photographs are uploaded (${photos})`);
    await p.getByRole('button', { name: 'Review and complete' }).click();
    await p.getByRole('button', { name: 'Finish inspection' }).click();

    // The customer's approval at the counter (the admin lowers the value with a reason).
    await p.locator('[data-qm="kiosk-approval"] [data-qm="kiosk-adjust"]').waitFor({ timeout: 15_000 });
    check(await p.getByText('Ahmed Hassan', { exact: true }).count() > 0, 'the approval shows who inspected');
    await p.screenshot({ path: `${OUT}/approval.png`, fullPage: true });
    await p.locator('[data-qm="kiosk-adjust"]').fill('-100');
    await p.locator('[data-qm="kiosk-adjust-reason"]').fill('Scratched frame');
    await p.locator('[data-qm="kiosk-agree"]').click();
    // The real print path of the documents (QMDocs.print without the dialog): the pages as an A4 PDF.
    const docPdf = async (name: string) => {
      await p.evaluate(`(function(){var root=document.querySelector('#qmdoc-overlay .qmdoc-root');var flow=root.getAttribute('data-flow')==='1';
        var pg=document.getElementById('qmdoc-pagecss');if(!pg){pg=document.createElement('style');pg.id='qmdoc-pagecss';document.head.appendChild(pg);}
        pg.textContent='@page{size:A4 portrait;margin:'+(flow?'12mm 0 14mm':'0')+'}';document.body.classList.add('qmdoc-printing');})()`);
      const pdf: Buffer = await p.pdf({ preferCSSPageSize: true, printBackground: true });
      await p.evaluate("document.body.classList.remove('qmdoc-printing')");
      writeFileSync(`${OUT}/${name}.pdf`, pdf);
      return (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
    };
    // The same documents on the 80 mm thermal printer: one continuous strip.
    const docThermal = async (name: string) => {
      await p.locator('[data-qm="doc-thermal"]').click();
      await p.waitForTimeout(300);
      const html = await p.evaluate(`'<!DOCTYPE html><html><head><meta charset="utf-8"><style>' + document.getElementById('qmdoc-css').textContent.split('@page{size:A4;margin:0}').join('') +
        '@page{size:80mm auto;margin:0}html,body{margin:0;background:#fff;width:80mm}.qmdoc-page.thermal{box-shadow:none;margin:0}</style></head><body>' +
        Array.prototype.map.call(document.querySelectorAll('#qmdoc-overlay .qmdoc-page.thermal'), function (x) { return x.outerHTML; }).join('') + '</body></html>'`) as string;
      dumps.push({ name: `${name}-thermal`, html });
      await p.locator('[data-qm="doc-thermal"]').click();
    };
    // The technical report and the receipt print separately (owner request 2026-12-19), and the acknowledgement to sign.
    await p.locator('[data-qm="kiosk-print-receipt"]').waitFor({ timeout: 15_000 });
    await p.locator('[data-qm="kiosk-print-receipt"]').click();
    await p.locator('#qmdoc-overlay').waitFor({ timeout: 15_000 });
    check(true, 'the receipt opens for printing on its own');
    await p.screenshot({ path: `${OUT}/receipt.png` });
    { const n = await docPdf('tradein-receipt'); check(n === 2, `print the trade-in receipt: ${n} A4 page(s)`); await docThermal('tradein-receipt'); }
    await p.keyboard.press('Escape');
    await p.locator('[data-qm="kiosk-print-report"]').click();
    await p.locator('#qmdoc-overlay').waitFor({ timeout: 15_000 });
    check(true, 'the technical report opens for printing on its own');
    { const n = await docPdf('tradein-report'); check(n === 2, `print the technical report: ${n} A4 page(s)`); await docThermal('tradein-report'); }
    await p.keyboard.press('Escape');
    if (await p.locator('#qmdoc-overlay').count()) await p.evaluate('window.QMDocs && window.QMDocs.close()');
    await p.locator('[data-qm="kiosk-again"]').waitFor({ timeout: 10_000 });
    check(['kiosk.submitTradeIn', 'tech.openInspection', 'kiosk.inspectionDone', 'kiosk.finishTradeIn'].every((c) => calls.includes(c)) && !calls.includes('tech.submitOffer'),
      'submit → inspection → inspectionDone → finishTradeIn; nothing to an owner');
    const row = (await t.deps.pool.query(`select t.channel, t.branch_id, t.created_by_staff, t.device_received, t.status, t.manual_adjustment::text as adj,
      t.owner_approved_at is not null as approved from public.trade_ins t join public.customers c on c.id = t.customer_id where c.phone like '%70708820'`)).rows;
    check(row.length === 1 && row[0].channel === 'KIOSK' && row[0].branch_id === 'BR-0001' && row[0].created_by_staff === agentId
      && row[0].device_received === true && row[0].approved === true && Number(row[0].adj) === -100,
      `completed at the counter: KIOSK, kiosk branch, device received, value lowered by 100 (${JSON.stringify(row)})`);
    await p.screenshot({ path: `${OUT}/done.png` });

    await p.getByRole('button', { name: 'Home' }).click();
    await p.locator('.kq-card table').waitFor({ timeout: 10_000 });
    check(await p.locator('.kq-card table tbody tr').count() >= 1, 'the home list shows the kiosk\'s trade-in');

    for (const w of [360, 768, 1280]) {
      await p.setViewportSize({ width: w, height: 800 });
      await p.waitForTimeout(150);
      const over = await p.evaluate('document.documentElement.scrollWidth - innerWidth') as number;
      check(over <= 0, `${w}px: no sideways scroll on the kiosk home (${over})`);
      if (w === 360) await p.screenshot({ path: `${OUT}/home-360.png`, fullPage: true });
    }

    // A device that is not in the list: the kiosk admin writes it and its base price, then inspects as usual.
    await p.locator('[data-qm="kiosk-tradein"]').click();
    await p.locator('[data-qm="kiosk-phone"]').fill('70708820');
    await p.locator('[data-qm="kiosk-find"]').click();
    await p.locator('[data-qm="kiosk-continue"]').click();
    await p.locator('[data-qm="kiosk-manual-device"]').click();
    await p.locator('[data-qm="manual-brand"]').fill('Nothing');
    await p.locator('[data-qm="manual-model"]').fill('Phone (3)');
    await p.locator('[data-qm="manual-storage"]').fill('256GB');
    await p.locator('[data-qm="manual-imei"]').fill('353456789012348');
    await p.locator('[data-qm="manual-basePrice"]').fill('1500');
    await p.screenshot({ path: `${OUT}/manual-device.png`, fullPage: true });
    await p.locator('[data-qm="kiosk-id-document"]').fill('P1234567');
    await p.locator('[data-qm="kiosk-consent-box"]').check();
    await p.locator('[data-qm="manual-start"]').click();
    await p.locator('[data-qm="kiosk-inspection"] .answer').first().waitFor({ timeout: 15_000 });
    const man = (await t.deps.pool.query(`select manual_device, manual_base_price::text as b, status from public.trade_ins where model_snapshot = 'Phone (3)'`)).rows;
    check(man.length === 1 && man[0].manual_device === true && man[0].b === '1500.00' && man[0].status === 'INSPECTION_IN_PROGRESS',
      `a device not in the list: entered by hand with its base price, inspection open (${JSON.stringify(man)})`);
    await p.locator('.kq-top a').first().click();
    await p.locator('[data-qm="kiosk-store"]').waitFor({ timeout: 10_000 });

    // Phase 3 (owner decision 2026-12-19): the stock manager fills the store; the kiosk sees it and sells from it.
    await t.call('stock.saveStore', sa, { branchId: 'BR-0001', name: 'City Center store' });
    await t.call('admin.saveKioskServiceItem', sa, { service: 'REPAIR', name: 'Screen replacement (smartphone)', price: 450, warrantyDays: 90 });
    const glass = String((await t.call('stock.saveItem', sa, { section: 'PROTECTION', name: 'Screen Protector – Matte', sku: '6290000000017', sellPrice: 150, unitCost: 25,
      opening: [{ branchId: 'BR-0001', quantity: 5 }] })).body.stockItemId);
    await t.call('stock.saveItem', sa, { section: 'SPARE_PARTS', name: 'iPhone 13 screen', sku: 'SP-IP13', brandId: 'BRD-001', collection: 'SMARTPHONE', sellPrice: 350,
      opening: [{ branchId: 'BR-0001', quantity: 2 }] });
    await p.locator('[data-qm="kiosk-store"]').click();
    await p.locator('[data-qm="store-spare_parts"]').click();
    await p.locator('[data-qm="store-moves"]').waitFor({ timeout: 10_000 });
    check(await p.locator('[data-qm="store-new"], [data-qm="store-receive"], [data-qm="store-count"], [data-qm="store-handover"]').count() === 0,
      'the kiosk store is read only: no new item, receive, count or handover');
    await p.screenshot({ path: `${OUT}/store.png`, fullPage: true });
    const vp = p.viewportSize();
    await p.setViewportSize({ width: 390, height: 844 });
    await p.waitForTimeout(300);
    const tops = await p.locator('.ks-tabs .btn').evaluateAll((bs: { getBoundingClientRect(): { top: number } }[]) => bs.map((b) => Math.round(b.getBoundingClientRect().top)));
    check(tops.length === 3 && new Set(tops).size === 1, `390px: the three store tabs side by side (${tops})`);
    await p.screenshot({ path: `${OUT}/store-390.png` });
    if (vp) await p.setViewportSize(vp);

    // Repair job card: paid at the Carrefour POS, the POS receipt number recorded.
    await p.locator('.kq-back').first().click();
    await p.locator('[data-qm="kiosk-repair"]').click();
    await p.locator('[data-qm="repair-new"]').click();
    await p.locator('[data-qm="kiosk-phone"]').fill('70708820');
    await p.locator('[data-qm="kiosk-find"]').click();
    await p.locator('[data-qm="kiosk-continue"]').click();
    await p.locator('[data-qm="repair-device"]').fill('iPhone 13');
    await p.locator('[data-qm="repair-imei"]').fill('356938035643809');
    await p.locator('[data-qm="repair-complaint"]').fill('Screen cracked, touch not responding');
    await p.locator('[data-qm="repair-open"]').click();
    await p.locator('[data-qm="kiosk-print-order"]').waitFor({ timeout: 10_000 });
    const jf = p.frameLocator('[data-qm="kiosk-print-order"] iframe');
    const jobQr = await jf.locator('[data-qm="order-qr"] svg').count().catch(() => 0);
    const jobText = (await jf.locator('body').textContent()) ?? '';
    const jobFront = (await jf.locator('.front').textContent()) ?? '';
    const jobTerms = (await jf.locator('[data-qm="order-terms"]').textContent()) ?? '';
    check(/2000011095666/.test(jobText), 'the job card carries the Carrefour repair barcode (2000011095666)');
    check(jobQr === 1 && /Repair Job Card/.test(jobText) && !/[\u0600-\u06FF]/.test(jobFront) && /[\u0600-\u06FF]/.test(jobTerms) && /CUSTOMER ELIGIBILITY/.test(jobTerms),
      `the job card: front in English, reference QR, terms on the back in English and Arabic (${jobQr})`);
    await p.screenshot({ path: `${OUT}/jobcard-print.png` }); await dump(p, 'kiosk-print-order', 'jobcard');
    await p.getByRole('button', { name: 'Close', exact: true }).last().click();
    await p.locator('[data-qm="repair-diagnose"]').click();
    await p.locator('[data-qm="repair-diagnosis"]').fill('Display assembly damaged');
    // Only items of the list: nothing chosen, or text typed by hand, is refused.
    await p.locator('[data-qm="repair-item"]').waitFor({ timeout: 10_000 });
    await p.locator('[data-qm="repair-item"]').fill('replaced screen guard');
    await p.locator('[data-qm="repair-amount"]').fill('40');
    await p.locator('[data-qm="repair-save-diagnosis"]').click();
    check(/Choose the item from the list/.test((await p.locator('.kq-card').first().textContent()) ?? ''), 'repair: an item written by hand is refused, it must be chosen from the list');
    await p.locator('[data-qm="repair-item"]').fill('');
    await p.locator('[data-qm="repair-item-option"]').first().waitFor({ timeout: 10_000 });
    await p.screenshot({ path: `${OUT}/repair-items-popup.png` });
    check(/^Service/.test((await p.locator('[data-qm="repair-item-option"]').first().textContent()) ?? ''), 'repair: "Service" is the first item of the list');
    await p.locator('[data-qm="repair-item-option"]').first().click();
    check(!(await p.locator('[data-qm="repair-qty"]').first().isVisible()), 'repair: a service has no quantity');
    await p.locator('[data-qm="repair-amount"]').first().fill('450');
    // The part, included in the service.
    await p.locator('[data-qm="repair-add-item"]').click();
    await p.locator('[data-qm="repair-item"]').nth(1).fill('13 screen');
    await p.locator('[data-qm="repair-item-option"]:visible').first().click();
    await p.locator('[data-qm="repair-amount"]').nth(1).fill('0');
    await p.locator('[data-qm="repair-remark"]').fill('INTERNAL-NOTE customer is a regular');
    check(/450\.00/.test((await p.locator('[data-qm="repair-total"]').textContent()) ?? ''), 'repair: the amount entered is the price to the customer');
    await p.screenshot({ path: `${OUT}/repair-diagnosis.png`, fullPage: true });
    await p.locator('[data-qm="repair-qty"]').nth(1).fill('2');
    check(await p.getByText('Amount each (QAR)').count() === 1, 'repair: with more than one piece the amount is for each');
    await p.locator('[data-qm="repair-qty"]').nth(1).fill('1');
    const wide = p.viewportSize(); await p.setViewportSize({ width: 390, height: 844 });
    await p.screenshot({ path: `${OUT}/repair-diagnosis-390.png`, fullPage: true });
    if (wide) await p.setViewportSize(wide);
    await p.locator('[data-qm="repair-save-diagnosis"]').click();
    await p.locator('[data-qm="kiosk-print-order"]').waitFor({ timeout: 10_000 });
    await p.getByRole('button', { name: 'Close', exact: true }).last().click();
    await p.locator('[data-qm="repair-agree"]').click();
    await p.locator('[data-qm="repair-ready"]').click();
    await p.locator('[data-qm="order-print"]').click();
    await p.locator('[data-qm="kiosk-print-order"]').waitFor({ timeout: 10_000 });
    const slipText = (await p.frameLocator('[data-qm="kiosk-print-order"] iframe').locator('body').textContent()) ?? '';
    check(/NOT A PAYMENT RECEIPT/.test(slipText) && /Amount to pay at the Carrefour POS/.test(slipText), 'the repair payment slip: not a payment receipt, pay at the Carrefour POS');
    check(await p.frameLocator('[data-qm="kiosk-print-order"] iframe').locator('[data-qm="pos-ean"] svg rect').count() > 20, 'the repair slip carries the Carrefour item as a linear barcode (EAN-13)');
    check(/Service/.test(slipText) && /450\.00/.test(slipText) && !/iPhone 13 screen/.test(slipText), 'the repair slip shows the service at its total price, not the included spare part');
    check(/2000011095666/.test(slipText) && /QM Electronic repair service/.test(slipText), 'the repair payment slip carries the Carrefour POS item QR code (2000011095666)');
    await p.screenshot({ path: `${OUT}/repair-slip.png` }); await dump(p, 'kiosk-print-order', 'repair-slip');
    await p.locator('[data-qm="print-thermal"]').click(); await p.waitForTimeout(400);
    const thermalText = (await p.frameLocator('[data-qm="kiosk-print-order"] iframe').locator('body').textContent()) ?? '';
    check(!/INTERNAL-NOTE/.test(slipText) && thermalText.length > 100 && !/INTERNAL-NOTE/.test(thermalText), 'the internal remark is not on the A4 or the thermal print');
    check(/INTERNAL-NOTE/.test((await p.locator('[data-qm="order-remark"]').textContent()) ?? ''), 'the internal remark shows on the job card on screen');
    await p.getByRole('button', { name: 'Close', exact: true }).last().click();
    await p.locator('[data-qm="repair-deliver"]').click();
    await p.locator('[data-qm="repair-pay-ref"]').fill('POS-1001');
    await p.getByRole('button', { name: 'Paid · hand over the device' }).click();
    await p.locator('[data-qm="kiosk-print-order"]').waitFor({ timeout: 10_000 });
    await p.screenshot({ path: `${OUT}/invoice-print.png` }); await dump(p, 'kiosk-print-order', 'repair-receipt'); await p.locator('[data-qm="print-thermal"]').click(); await dump(p, 'kiosk-print-order', 'repair-receipt-thermal');
    await p.getByRole('button', { name: 'Close', exact: true }).last().click();
    const job = (await t.deps.pool.query(`select status, total::text as total, payment_method, payment_reference from public.kiosk_orders where service = 'REPAIR'`)).rows;
    const part = (await t.deps.pool.query(`select l.quantity from public.kiosk_stock_levels l join public.kiosk_stock_items s on s.id = l.stock_item_id where s.name = 'iPhone 13 screen'`)).rows[0];
    check(job.length === 1 && job[0].status === 'DELIVERED' && Number(job[0].total) === 450 && job[0].payment_method === 'PARTNER_POS' && job[0].payment_reference === 'POS-1001' && part.quantity === 1,
      `repair: diagnosis (screen replacement 450, part for the store) → agreed → ready → paid at the Carrefour POS; the part left the store (${JSON.stringify(job)} / ${part.quantity})`);

    // Screen protection: product → device (by hand here) → IMEI → payment slip → paid at the POS → receipt; then a replacement at 20 QAR.
    await p.locator('.kq-back').first().click();
    await p.locator('.kq-back').first().click();
    const sell = async (replacement: boolean) => {
      await p.locator('[data-qm="kiosk-protection"]').click();
      await p.locator('[data-qm="protection-new"]').click();
      await p.locator('[data-qm="kiosk-phone"]').fill('70708820');
      await p.locator('[data-qm="kiosk-find"]').click();
      await p.locator('[data-qm="kiosk-continue"]').click();
      await p.locator('[data-qm="protection-product"] option:not([disabled])').nth(1).waitFor({ state: 'attached' });
      await p.locator('[data-qm="protection-product"]').selectOption({ index: 1 });
      // The model field pops up the catalogue while typing; its last line writes the device by hand (Shabeer 2026-12-22).
      await p.locator('[data-qm="protection-model-search"]').fill(replacement ? 'Orbit' : 'Nothing Phone 9');
      await p.locator('[data-qm="protection-manual-option"]').waitFor({ timeout: 10_000 });
      if (replacement) {
        const n = await p.locator('[data-qm="protection-model-option"]').count();
        await p.screenshot({ path: `${OUT}/protection-model-popup.png` });
        await p.locator('[data-qm="protection-model-option"]').first().click();
        check(n > 0 && /\u2713/.test((await p.locator('[data-qm="protection-chosen"]').textContent()) ?? ''), `protection: typing pops up the matching models (${n}) and one is chosen`);
      } else {
        // Not in the list: the last line goes to "Other", where the brand name and the model are typed (owner request 2027-01-02).
        await p.locator('[data-qm="protection-manual-option"]').click();
        const brand = p.locator('[data-qm="protection-brand"]'); const model = p.locator('[data-qm="protection-model-search"]'); const other = p.locator('[data-qm="protection-other-brand"]');
        check(await brand.inputValue() === '__other' && await model.inputValue() === 'Nothing Phone 9' && await other.isVisible(), 'protection: a model not in the list goes to the brand "Other", keeping what was typed');
        await p.locator('[data-qm="protection-complete"]').click();
        check(/Enter the brand name/.test((await p.locator('.kq-card').first().textContent()) ?? ''), 'protection: "Other" asks for the brand name');
        await other.fill('Nothing');
        check(/\u2713 Nothing Phone 9 /.test((await p.locator('[data-qm="protection-chosen"]').textContent()) ?? ''), 'protection: the brand name is not written twice');
        await p.screenshot({ path: `${OUT}/protection-other-brand.png`, fullPage: true });
        check(/^Other/.test((await brand.locator('option').last().textContent()) ?? ''), 'protection: "Other" is in the brand list');
        // A new model of a brand in the list is typed under that brand.
        await brand.selectOption({ index: 1 }); const known = (await brand.locator('option').nth(1).textContent()) ?? '';
        check(!(await other.isVisible()), 'protection: the brand name field goes away with a brand of the list');
        await model.fill('Brandnew 99');
        check((await p.locator('[data-qm="protection-chosen"]').textContent()) === `\u2713 ${known} Brandnew 99 (typed by hand)`, 'protection: a new model is typed under its brand');
        await p.screenshot({ path: `${OUT}/protection-new-model.png`, fullPage: true });
        await brand.selectOption('__other'); await other.fill('Apple'); await model.fill('iPhone 15 Pro Max');
      }
      if (!replacement && cam) {
        // The camera reads the IMEI barcode.
        await p.locator('[data-qm="imei-scan"]').click();
        await p.waitForFunction(`(document.querySelector('[data-qm="protection-imei"]') || {}).value === '490154203237518'`, null, { timeout: 20_000 });
        check(true, 'protection: the camera scans the IMEI barcode into the field');
      } else {
        // A USB / Bluetooth scanner types the digits and Enter.
        await p.locator('[data-qm="protection-imei"]').pressSequentially('490154203237518', { delay: 5 });
        await p.locator('[data-qm="protection-imei"]').press('Enter');
      }
      if (replacement) {
        await p.locator('[data-qm="protection-plan"]').waitFor({ timeout: 10_000 });
        const planText = await p.locator('[data-qm="protection-plan"]').textContent();
        check(/3 of 3 replacements left/.test(planText ?? ''), `the plan shows on the IMEI typed by a scanner (${planText})`);
        await p.locator('[data-qm="protection-replacement"]').check({ timeout: 10_000 });
      }
      await p.screenshot({ path: `${OUT}/protection-${replacement ? 'replacement' : 'new'}.png`, fullPage: true });
      await p.locator('[data-qm="protection-complete"]').click();
      await p.locator('[data-qm="kiosk-print-order"]').waitFor({ timeout: 10_000 });
      const f = p.frameLocator('[data-qm="kiosk-print-order"] iframe');
      const text = (await f.locator('body').textContent()) ?? '';
      if (!replacement) {
        const front = (await f.locator('.front').textContent()) ?? '';
        check(/2000011095659/.test(text) && /QM Screen protection/.test(text) && await f.locator('[data-qm="pos-barcode"] svg').count() === 1 && await f.locator('[data-qm="pos-ean"] svg rect').count() > 20, 'the protection slip carries the Carrefour POS item as a linear barcode only (2000011095659)');
        check(/Screen Protection Payment Slip/.test(text) && /NOT A PAYMENT RECEIPT/.test(text) && /SCREEN PROTECTION PLAN/.test(text) && /خطة حماية الشاشة/.test(text) && !/[\u0600-\u06FF]/.test(front),
          'the protection slip: front in English, not a payment receipt, the plan policy on the back in English and Arabic');
        await p.screenshot({ path: `${OUT}/protection-slip.png` }); await dump(p, 'kiosk-print-order', 'protection-slip');
      }
      await p.getByRole('button', { name: 'Close', exact: true }).last().click();
      await p.locator('[data-qm="protection-paid"]').click();
      await p.locator('[data-qm="protection-pay-ref"]').fill(replacement ? 'POS-2002' : 'POS-2001');
      await p.getByRole('button', { name: 'Confirm', exact: true }).last().click();
      await p.locator('[data-qm="kiosk-print-order"]').waitFor({ timeout: 10_000 });
      const rt = (await p.frameLocator('[data-qm="kiosk-print-order"] iframe').locator('body').textContent()) ?? '';
      check(/Service Receipt/.test(rt) && /Paid at the Carrefour POS/.test(rt), `protection ${replacement ? 'replacement' : 'sale'}: paid at the POS, the service receipt prints`);
      if (!replacement) { await p.screenshot({ path: `${OUT}/protection-receipt.png` }); await dump(p, 'kiosk-print-order', 'protection-receipt'); await p.locator('[data-qm="print-thermal"]').click(); await dump(p, 'kiosk-print-order', 'protection-receipt-thermal'); }
      else { await dump(p, 'kiosk-print-order', 'replacement-receipt'); await p.locator('[data-qm="print-thermal"]').click(); await dump(p, 'kiosk-print-order', 'replacement-receipt-thermal'); }
      await p.getByRole('button', { name: 'Close', exact: true }).last().click();
      await p.locator('.kq-top a').first().click();
    };
    await sell(false);
    await sell(true);
    const sale = (await t.deps.pool.query(`select status, total::text as total, payment_method, replacement from public.kiosk_orders where service = 'SCREEN_PROTECTION' order by id`)).rows;
    const gl = (await t.deps.pool.query(`select quantity from public.kiosk_stock_levels where stock_item_id = $1`, [glass])).rows[0];
    const plan = (await t.deps.pool.query(`select replacements_used from public.kiosk_protection_plans where imei = '490154203237518'`)).rows[0];
    check(sale.length === 2 && sale.every((s) => s.status === 'COMPLETED' && s.payment_method === 'PARTNER_POS') && Number(sale[0].total) === 150 && Number(sale[1].total) === 20 &&
      sale[1].replacement === true && gl.quantity === 3 && plan?.replacements_used === 1,
      `screen protection: 150 QAR with a plan, then a replacement at 20 QAR; two left the store (${JSON.stringify(sale)} / ${gl.quantity} / ${JSON.stringify(plan)})`);
    // History (Shabeer's request 2026-12-22): the customer's mobile, then the device's IMEI, show everything on it.
    await p.locator('[data-qm="history-query"]').fill('70708820');
    await p.locator('[data-qm="history-search"]').click();
    await p.locator('[data-qm="history-summary"]').waitFor({ timeout: 10_000 });
    const hs = (await p.locator('[data-qm="history-summary"]').textContent()) ?? '';
    await p.screenshot({ path: `${OUT}/history-phone.png`, fullPage: true });
    await p.locator('[data-qm="history-query"]').fill('490154203237518');
    await p.locator('[data-qm="history-search"]').click();
    await p.waitForFunction(`/IMEI/.test((document.querySelector('[data-qm="history-summary"]') || {}).textContent || '')`, null, { timeout: 10_000 });
    const hi = (await p.locator('[data-qm="history-summary"]').textContent()) ?? '';
    check(/Screen protection: 2/.test(hs) && /Repairs: 1/.test(hs) && /Screen protection: 2/.test(hi), `history: by mobile (${hs}) and by IMEI (${hi})`);
    await p.locator('[data-qm="history-open"]').first().click();
    await p.locator('.kq-back').first().waitFor();
    await p.locator('.kq-back').first().click();
    await p.locator('.kq-back').first().click();
    await p.locator('[data-qm="kiosk-catalogue"]').waitFor({ timeout: 10_000 });
    await p.locator('[data-qm="kiosk-catalogue"]').click();
    await p.locator('[data-qm="catalogue-new"]').waitFor({ timeout: 10_000 });
    await p.screenshot({ path: `${OUT}/catalogue.png`, fullPage: true });
    for (const w of [360, 1280]) {
      await p.setViewportSize({ width: w, height: 800 });
      await p.waitForTimeout(150);
      const over = await p.evaluate('document.documentElement.scrollWidth - innerWidth') as number;
      check(over <= 0, `${w}px: no sideways scroll on Services & prices (${over})`);
    }
    await p.setViewportSize({ width: 1024, height: 768 });
    await p.locator('.kq-top a').first().click();
    await p.locator('[data-qm="kiosk-users"]').waitFor({ timeout: 10_000 });

    // Users: name, branch, username and password in one form.
    await p.locator('[data-qm="kiosk-users"]').click();
    await p.locator('[data-qm="user-add"]').click();
    await p.locator('[data-qm="user-name"]').fill('Counter Agent');
    await p.locator('[data-qm="user-phone"]').fill('55000612');
    await p.locator('[data-qm="user-branch"]').selectOption('BR-0001');
    await p.locator('[data-qm="user-username"]').fill('counter.agent');
    await p.locator('[data-qm="user-password"]').fill('Count-88');
    await p.screenshot({ path: `${OUT}/user-add.png` });
    await p.getByRole('button', { name: 'Add user', exact: true }).click();
    await p.locator('tr:has-text("Counter Agent")').first().waitFor({ timeout: 10_000 });
    await p.screenshot({ path: `${OUT}/users.png` });
    const agentRow = (await t.deps.pool.query(`select role, branch_id, auth_user_id is not null as has_login from public.app_users where username = 'counter.agent'`)).rows[0];
    check(!!agentRow && agentRow.role === 'KIOSK_AGENT' && agentRow.branch_id === 'BR-0001' && agentRow.has_login === true,
      `the store manager added a person at this branch with a password, in one form (${JSON.stringify(agentRow)})`);

    await p.locator('[data-qm="kiosk-signout"]').click();
    await p.locator('[data-qm="kiosk-signin"]').waitFor({ timeout: 10_000 });
    check(true, 'sign-out returns to the kiosk sign-in');
    await p.locator('[data-qm="staff-login-id"]').fill('counter.agent');
    await p.locator('input[type=password]').fill('Count-88');
    await p.getByRole('button', { name: 'Sign in' }).click();
    await p.locator('[data-qm="kiosk-tradein"]').waitFor({ timeout: 10_000 });
    check(await p.locator('[data-qm="kiosk-users"]').count() === 0, 'the agent signs in; no Users screen for an agent');
    for (const w of [360, 1024]) {
      await p.setViewportSize({ width: w, height: 768 });
      const whoText = String(await p.locator('[data-qm="who"]').innerText());
      check(await p.locator('[data-qm="who"]').isVisible() && /Counter Agent/.test(whoText) && /City Center/.test(whoText), `${w}px: the branch is beside the name at the top (${whoText.replace(/\s+/g, ' ')})`);
      await p.screenshot({ path: `${OUT}/agent-home-${w}.png` });
    }
    // Reports (owner request 2026-12-29): the agent's own branch, no branch to choose, Excel of both.
    await p.locator('[data-qm="kiosk-reports"]').click();
    await p.locator('[data-qm="sales-report"] table').waitFor({ timeout: 10_000 });
    check(await p.locator('[data-qm="sales-tab-analysis"]').count() === 0, 'counter staff have no analysis tab');
    const head = String(await p.locator('[data-qm="report-heading"]').innerText());
    check(/^City Center/.test(head) && !(await p.locator('[data-qm="sales-branch"]').isVisible()), `the agent's sales report is their own branch, with no branch to choose (${head})`);
    const paidDb = Number((await t.deps.pool.query(`select coalesce(sum(total),0) as v from public.kiosk_orders where status in ('COMPLETED','DELIVERED') and branch_id = 'BR-0001'`)).rows[0].v);
    const shown = String(await p.locator('[data-qm="report-summary"] b').first().innerText());
    check(Number(shown.replace(/,/g, '')) === paidDb && paidDb > 0, `the total is what was paid (${shown} / ${paidDb})`);
    await p.screenshot({ path: `${OUT}/report-sales-agent.png`, fullPage: true });
    const [d1] = await Promise.all([p.waitForEvent('download'), p.locator('[data-qm="report-excel"]').click()]);
    check(/^sales-report-.*xlsx$/.test(d1.suggestedFilename()), `sales in Excel (${d1.suggestedFilename()})`);
    await p.locator('[data-qm="sales-view"]').selectOption('ITEM');
    await p.locator('th:has-text("Qty sold")').waitFor({ timeout: 10_000 });
    await p.locator('[data-qm="reports-stock"]').click();
    await p.locator('[data-qm="stock-report"] table').waitFor({ timeout: 10_000 });
    check(!(await p.locator('[data-qm="stockrep-store"]').isVisible()) && await p.locator('th:has-text("cost")').count() === 0, "the agent's stock report: own store, no cost");
    const [d2] = await Promise.all([p.waitForEvent('download'), p.locator('[data-qm="report-excel"]').click()]);
    check(/^warehouse-stock-.*xlsx$/.test(d2.suggestedFilename()), `stock in Excel (${d2.suggestedFilename()})`);
    await p.setViewportSize({ width: 360, height: 780 });
    const repOver = await p.evaluate('document.documentElement.scrollWidth - innerWidth') as number;
    check(repOver <= 0, `360px: no sideways scroll on the reports (${repOver})`);
    check(await p.locator('[data-qm="stock-report"] tbody td', { hasText: '150.00' } as never).first().isVisible(), '360px: the stock rows are readable without scrolling sideways');
    await p.locator('[data-qm="stock-report"] tfoot').scrollIntoViewIfNeeded(); await p.waitForTimeout(4500);
    await p.screenshot({ path: `${OUT}/report-stock-360.png` });
    await ctx.close();

    // The owner's Users page, a technician placed at a branch, and the name with the branch in the other workspaces.
    for (const [who, page] of [['USR-00001', 'a-staff'], ['tech', '']] as const) {
      let user = who as string;
      if (who === 'USR-00001') { await t.deps.pool.query(`update public.app_users set username = 'the.owner' where id = 'USR-00001'`); }
      const uid = who === 'tech' ? String((await t.call('admin.updateStaff', sa, { mode: 'CREATE', phone: '55000615', fullName: 'Branch Technician', role: 'TECHNICIAN', branchId: 'BR-0001', username: 'branch.tech' }, idemKey())).body.userId) : who;
      const by = who === 'tech' ? sa : await (async () => { const m = await t.call('admin.updateStaff', sa, { mode: 'CREATE', phone: '55000616', fullName: 'Second Owner', role: 'SUPER_ADMIN', username: 'second.owner' }, idemKey()); return t.tokenFor(String(m.body.userId)); })();
      user = who === 'tech' ? 'branch.tech' : 'the.owner';
      const okPw = await t.call('admin.setStaffPassword', by, { userId: uid, password: PW });
      check(okPw.status === 200, `${user}: password set (${okPw.status} ${String(okPw.body.message)})`);
      if (who === 'USR-00001') { await t.deps.pool.query(`select pg_sleep(1.1)`); sa = await t.tokenFor('USR-00001'); }
      const uctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      const u = await uctx.newPage();
      u.on('pageerror', (e: Error) => errors.push(e.message));
      await u.goto(`${webOrigin}/kiosk`);
      await u.locator('[data-qm="staff-login-id"]').fill(user);
      await u.locator('input[type=password]').fill(PW);
      await u.getByRole('button', { name: 'Sign in' }).click();
      await u.locator('.topbar [data-qm="who"]').waitFor({ timeout: 10_000 });
      const txt = String(await u.locator('.topbar [data-qm="who"]').innerText()).replace(/\s+/g, ' ');
      check(who === 'tech' ? /Branch Technician City Center/.test(txt) : /All branches/.test(txt), `${user}: name and branch at the top (${txt})`);
      if (page) {
        await u.locator(`.nav-item[data-page="${page}"]`).click();
        await u.locator('[data-qm="users-page"] table').waitFor({ timeout: 10_000 });
        await u.screenshot({ path: `${OUT}/owner-users.png` });
        await u.locator('[data-qm="user-search"]').fill('counter.agent');
        check(await u.locator('[data-qm="users-page"] tbody tr').count() === 1, 'the search finds a person by username');
        await u.locator('[data-qm="user-edit"]').first().click();
        await u.locator('[data-qm="user-branch"]').selectOption('BR-0002');
        await u.screenshot({ path: `${OUT}/owner-edit.png` });
        await u.getByRole('button', { name: 'Save', exact: true }).click();
        await u.waitForTimeout(1000);
        const moved = (await t.deps.pool.query(`select branch_id from public.app_users where username = 'counter.agent'`)).rows[0].branch_id;
        check(moved === 'BR-0002', `the owner moves a person to another branch from Edit (${moved})`);
        await u.locator('[data-qm="user-add"]').click();
        await u.locator('[data-qm="user-role"]').selectOption('STORE_MANAGER');
        check(await u.locator('[data-qm="user-branch"]').isDisabled(), 'a store manager covers all branches');
        await u.screenshot({ path: `${OUT}/owner-add.png` });
        check(!/Branch admin/i.test(String(await u.locator('[data-qm="user-role"]').innerText())), 'the role list has no branch admin');
      } else await u.screenshot({ path: `${OUT}/technician-top.png` });
      await u.setViewportSize({ width: 360, height: 780 });
      const over = await u.evaluate('document.documentElement.scrollWidth - innerWidth') as number;
      check(over <= 0, `${user} at 360px: no sideways scroll (${over})`);
      await u.screenshot({ path: `${OUT}/${user}-360.png` });
      await uctx.close();
    }

    // The stock manager's workspace (owner decision 2026-12-19): dashboard, a new item with its opening quantity,
    // a purchase by barcode, a stock count, and the handover of the received devices with the storekeeper's receipt.
    const smMade = await t.call('admin.updateStaff', sa, { mode: 'CREATE', phone: '55000613', fullName: 'Shabbir Stock', role: 'STOCK_MANAGER', username: 'stock.manager' }, idemKey());
    await t.call('admin.setStaffPassword', sa, { userId: String(smMade.body.userId), password: PW });
    const sctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const s = await sctx.newPage();
    s.on('pageerror', (e: Error) => errors.push(e.message));
    await s.goto(`${webOrigin}/?signin`);
    await s.locator('text=Staff sign-in (email and password)').click();
    await s.locator('[data-qm=staff-login-id]').fill('stock.manager');
    await s.locator('input[type=password]').fill(PW);
    await s.getByRole('button', { name: 'Sign in' }).click();
    await s.locator('[data-qm="stock-kpis"]').waitFor({ timeout: 15_000 });
    check(await s.locator('[data-qm="stock-store-card"]').count() === 1, 'the stock manager signs in to the dashboard: one store card');
    await s.screenshot({ path: `${OUT}/stock-dashboard.png`, fullPage: true });
    for (const [page, tagName] of [['r-sales', 'sales-report'], ['r-stock', 'stock-report']] as const) {
      await s.locator(`.nav-item[data-page="${page}"]`).click();
      await s.locator(`[data-qm="${tagName}"] table`).waitFor({ timeout: 10_000 });
      await s.screenshot({ path: `${OUT}/${tagName}.png` });
      check(await s.locator(`[data-qm="${page === 'r-sales' ? 'sales-branch' : 'stockrep-store'}"]`).isVisible(), `the stock manager opens ${tagName} and can choose the branch`);
    }
    await s.evaluate("QM.go('s-items')");
    await s.locator('[data-qm="item-new"]').click();
    await s.locator('[data-qm="item-section"]').selectOption('SERVICE');
    check(!(await s.locator('[data-qm="item-qty"]').first().isVisible()) && !(await s.locator('[data-qm="item-brand"]').isVisible()) && await s.locator('[data-qm="item-price"]').isVisible(), 'a new service item asks for no quantity, brand or stock level');
    await s.locator('[data-qm="item-section"]').selectOption('SPARE_PARTS');
    check(await s.locator('[data-qm="item-qty"]').first().isVisible(), 'a new spare part still asks for its opening quantity');
    await s.locator('[data-qm="item-name"]').fill('Galaxy S22 battery');
    await s.locator('[data-qm="item-sku"]').fill('SP-S22-BAT');
    await s.locator('[data-qm="item-brand"]').selectOption('BRD-001');
    await s.locator('[data-qm="item-collection"]').selectOption('SMARTPHONE');
    await s.locator('[data-qm="item-price"]').fill('120');
    await s.locator('[data-qm="item-qty"]').first().fill('4');
    await s.getByRole('button', { name: 'Save', exact: true }).last().click();
    await s.locator('text=Galaxy S22 battery').first().waitFor({ timeout: 10_000 });
    await s.screenshot({ path: `${OUT}/stock-items.png`, fullPage: true });
    await s.evaluate("QM.go('s-purchase')");
    await s.locator('[data-qm="purchase-store"]').selectOption('BR-0001');
    for (let i = 0; i < 3; i++) { await s.locator('[data-qm="count-scan"]').fill('SP-S22-BAT'); await s.locator('[data-qm="count-scan"]').press('Enter'); }
    await s.locator('[data-qm="purchase-save"]').click();
    await s.locator('text=Purchase').first().waitFor();
    await s.waitForTimeout(800);
    const sp22 = (await t.deps.pool.query(`select l.quantity, i.collection, i.brand_id from public.kiosk_stock_levels l join public.kiosk_stock_items i on i.id = l.stock_item_id where i.sku = 'SP-S22-BAT'`)).rows[0];
    check(sp22?.quantity === 7 && sp22.collection === 'SMARTPHONE' && sp22.brand_id === 'BRD-001', `a spare part added with brand, collection and 4 to start, then 3 bought by barcode (${JSON.stringify(sp22)})`);
    // Purchase with a new barcode: barcode, name, quantity, cost and price on one line (owner request 2026-12-20).
    await s.evaluate("QM.go('s-purchase')");
    await s.locator('[data-qm="purchase-store"]').selectOption('BR-0001');
    await s.locator('[data-qm="count-scan"]').fill('NEW-E2E-001'); await s.locator('[data-qm="count-scan"]').press('Enter');
    await s.locator('[data-qm="buy-name"]').first().fill('Pixel 8 battery');
    await s.locator('[data-qm="line-qty"]').first().fill('2');
    await s.locator('[data-qm="buy-price"]').first().fill('160');
    await s.screenshot({ path: `${OUT}/purchase-new-barcode.png`, fullPage: true });
    await s.locator('[data-qm="purchase-save"]').click();
    await s.getByRole('button', { name: 'Yes, add and receive' }).click();
    await s.waitForTimeout(1200);
    const nb = (await t.deps.pool.query(`select i.sell_price, l.quantity from public.kiosk_stock_items i join public.kiosk_stock_levels l on l.stock_item_id = i.id where i.sku = 'NEW-E2E-001'`)).rows[0];
    check(Number(nb?.sell_price) === 160 && nb?.quantity === 2, `purchase: a new barcode becomes a product with its price and stock (${JSON.stringify(nb)})`);
    // Goods receipt (owner request 2026-12-28): the item popup while typing, serial numbers, the Excel sample filled in and uploaded.
    await s.evaluate("QM.go('s-purchase')");
    await s.locator('[data-qm="purchase-store"]').selectOption('BR-0001');
    await s.locator('[data-qm="buy-name"]').first().pressSequentially('batt s22');
    await s.locator('[data-qm="item-suggest"] [role=option]').first().waitFor({ timeout: 5_000 });
    const popup = String(await s.locator('[data-qm="item-suggest"]').innerText()).replace(/\s+/g, ' ');
    check(/Galaxy S22 battery/.test(popup) && /SP-S22-BAT/.test(popup) && /Stock 7/.test(popup) && !/Pixel/.test(popup), `goods receipt: typing words in the description pops up the matching item (${popup})`);
    await s.screenshot({ path: `${OUT}/grpo-popup.png` });
    await s.locator('[data-qm="buy-name"]').first().press('ArrowDown'); await s.locator('[data-qm="buy-name"]').first().press('Enter');
    check(await s.locator('[data-qm="buy-sku"]').first().inputValue() === 'SP-S22-BAT', 'goods receipt: Enter fills the part no. and the description');
    await s.locator('[data-qm="buy-serial"]').first().fill('SN1 SN2');
    check(await s.locator('[data-qm="line-qty"]').first().inputValue() === '2', 'goods receipt: the qty is counted from the serial numbers');
    await s.locator('[data-qm="buy-sku"]').nth(1).pressSequentially('new-e');
    await s.locator('[data-qm="item-suggest"] [role=option]').first().click();
    check(await s.locator('[data-qm="buy-name"]').nth(1).inputValue() === 'Pixel 8 battery', 'goods receipt: a tap in the part no. popup fills the line');
    await s.locator('[data-qm="line-qty"]').nth(1).fill('1');
    const [dl] = await Promise.all([s.waitForEvent('download'), s.locator('[data-qm="gr-sample"]').click()]);
    const sample = `${OUT}/${dl.suggestedFilename()}`; await dl.saveAs(sample);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(sample);
    check(wb.worksheets.map((x) => x.name).join() === 'Goods receipt,Example,Item list', `the Excel sample: ${wb.worksheets.map((x) => x.name).join()}`);
    wb.worksheets[0]!.addRow(['SP-S22-BAT', '', '', 5]); wb.worksheets[0]!.addRow(['XL-001', 'Excel camera lens', '', 3, 10, 25]);
    await wb.xlsx.writeFile(sample);
    await s.locator('[data-qm="gr-file"]').setInputFiles(sample);
    await s.locator('[data-qm="gr-new"]:visible').first().waitFor({ timeout: 10_000 });
    const sumText = String(await s.locator('[data-qm="gr-sum"]').innerText());
    check(/^4 line\(s\) • 3 part no\(s\) • Total qty: 11/.test(sumText), `the uploaded rows join the typed ones for checking (${sumText})`);
    await s.waitForTimeout(300);
    await s.screenshot({ path: `${OUT}/grpo-form.png`, fullPage: true });
    for (const w of [360, 1280]) {
      await s.setViewportSize({ width: w, height: 860 }); await s.waitForTimeout(150);
      const over = await s.evaluate('document.documentElement.scrollWidth - innerWidth') as number;
      check(over <= 0, `${w}px: no sideways scroll on the goods receipt (${over})`);
      if (w === 360) await s.screenshot({ path: `${OUT}/grpo-360.png`, fullPage: true });
    }
    await s.locator('[data-qm="purchase-save"]').click();
    await s.getByRole('button', { name: 'Yes, add and receive' }).click();
    await s.waitForTimeout(1200);
    const gr = (await t.deps.pool.query(`select i.sku, l.quantity from public.kiosk_stock_items i join public.kiosk_stock_levels l on l.stock_item_id = i.id where i.sku in ('SP-S22-BAT','NEW-E2E-001','XL-001') order by 1`)).rows;
    check(JSON.stringify(gr.map((x: { quantity: number }) => x.quantity)) === '[3,14,3]', `goods received: typed, tapped and uploaded lines are all in the store (${JSON.stringify(gr)})`);
    await s.evaluate("QM.go('s-speed')");
    await s.locator('[data-qm="speed-export"]').waitFor({ timeout: 10_000 });
    await s.screenshot({ path: `${OUT}/fast-slow.png`, fullPage: true });
    check(await s.locator('[data-qm="speed-fast"]').count() === 1, 'fast & slow sellers: report with filters');
    // Purchase order (owner request 2026-12-20): draft with a scanned item, send and print for the supplier, receive part of it.
    await s.evaluate("QM.go('s-po')");
    await s.locator('[data-qm="po-new"]').click();
    await s.locator('[data-qm="po-supplier"]').fill('Doha Parts Trading');
    await s.locator('[data-qm="po-store"]').selectOption('BR-0001');
    await s.locator('[data-qm="po-date"]').fill('2026-12-30');
    for (let i = 0; i < 4; i++) { await s.locator('.modal [data-qm="count-scan"], [role=dialog] [data-qm="count-scan"]').first().fill('SP-S22-BAT'); await s.locator('.modal [data-qm="count-scan"], [role=dialog] [data-qm="count-scan"]').first().press('Enter'); }
    await s.getByRole('button', { name: 'Save draft', exact: true }).click();
    await s.locator('[data-qm="po-send"]').waitFor({ timeout: 10_000 });
    await s.screenshot({ path: `${OUT}/po-draft.png`, fullPage: true });
    await s.locator('[data-qm="po-send"]').click();
    await s.getByRole('button', { name: 'Send', exact: true }).last().click();
    await s.locator('[data-qm="stock-print-po"]').waitFor({ timeout: 10_000 });
    const pof = s.frameLocator('[data-qm="stock-print-po"] iframe');
    const poText = (await pof.locator('body').textContent()) ?? '';
    check(/Purchase Order/.test(poText) && /Doha Parts Trading/.test(poText) && await pof.locator('[data-qm="po-qr"] svg').count() === 1, 'purchase order: printed for the supplier with its QR code');
    dumps.push({ name: 'purchase-order', html: String(await s.locator('[data-qm="stock-print-po"] iframe').getAttribute('srcdoc')) });
    await s.screenshot({ path: `${OUT}/po-print.png` });
    await s.getByRole('button', { name: 'Close', exact: true }).last().click();
    await s.locator('[data-qm="po-receive"]').click();
    await s.locator('[data-qm="po-recv-qty"]').first().fill('3');
    await s.getByRole('button', { name: 'Receive into the store', exact: true }).click();
    await s.locator('[data-qm="po-view"]').waitFor({ timeout: 10_000 });
    await s.waitForTimeout(500);
    const po = (await t.deps.pool.query(`select o.status, l.quantity, l.received from public.kiosk_purchase_orders o join public.kiosk_purchase_order_lines l on l.po_id = o.id`)).rows[0];
    check(po?.status === 'PARTIAL' && po.quantity === 4 && po.received === 3, `purchase order: 4 ordered by barcode, 3 received, 1 outstanding (${JSON.stringify(po)})`);
    await s.screenshot({ path: `${OUT}/po-partial.png`, fullPage: true });
    await s.evaluate("QM.go('s-count')");
    await s.locator('[data-qm="count-section"]').selectOption('PROTECTION');
    await s.locator('[data-qm="count-scan"]').waitFor({ timeout: 10_000 });
    for (const code of ['6290000000017', '6290000000017', '999']) { await s.locator('[data-qm="count-scan"]').fill(code); await s.locator('[data-qm="count-scan"]').press('Enter'); }
    await s.screenshot({ path: `${OUT}/stock-count.png`, fullPage: true });
    await s.locator('[data-qm="count-apply"]').click();
    await s.getByRole('button', { name: 'Apply', exact: true }).last().click();
    await s.waitForTimeout(1200);
    const gm = (await t.deps.pool.query(`select change, reason from public.kiosk_stock_moves where stock_item_id = $1 order by id desc limit 1`, [glass])).rows[0];
    check(gm?.change === -1 && gm.reason === 'COUNT', `stock count: 2 counted of 3, applied as a recorded correction (${JSON.stringify(gm)})`);
    await s.evaluate("QM.go('s-handover')");
    await s.locator('[data-qm="handover-store"]').selectOption('BR-0001');
    await s.locator('[data-qm="handover-storekeeper"]').fill('Rauf Store');
    await s.locator('[data-qm="handover-confirm"]').click();
    await s.getByRole('button', { name: 'Confirm', exact: true }).last().click();
    await s.locator('[data-qm="stock-print-handover"]').waitFor({ timeout: 10_000 });
    const hf = s.frameLocator('[data-qm="stock-print-handover"] iframe');
    const hText = (await hf.locator('body').textContent()) ?? '';
    const hQr = await hf.locator('[data-qm="handover-qr"] svg').count();
    check(/Stock Handover Receipt/.test(hText) && /Rauf Store/.test(hText) && hQr === 1 && !/[\u0600-\u06FF]/.test(hText), `handover receipt: English only, to the storekeeper, reference QR (${hQr})`);
    await s.screenshot({ path: `${OUT}/handover-receipt.png` }); await dump(s, 'stock-print-handover', 'handover');
    const left = (await t.deps.pool.query(`select count(*)::int as n from public.trade_ins where branch_id = 'BR-0001' and device_received and collected_at is null`)).rows[0].n;
    check(left === 0, `handed over: no device left in the store (${left})`);
    for (const w of [390, 1280]) {
      await s.setViewportSize({ width: w, height: 800 });
      await s.evaluate("QM.go('s-dash')"); await s.locator('[data-qm="stock-kpis"]').waitFor();
      const over = await s.evaluate('document.documentElement.scrollWidth - innerWidth') as number;
      check(over <= 0, `${w}px: no sideways scroll on the stock dashboard (${over})`);
    }
    await sctx.close();
    // The supervisor (owner request 2026-12-30): every branch, its reports, transfer and count; nothing to buy or edit.
    await t.call('stock.saveStore', sa, { branchId: 'BR-0002', name: 'Second store' });
    const users = (await t.call('admin.staff', sa, {})).body.grantableRoles as { role: string; label: string; needsBranch: boolean }[];
    check(users.some((r) => r.role === 'SUPERVISOR' && r.label === 'Supervisor' && !r.needsBranch), 'Users offers the Supervisor role, without a branch');
    const supMade = await t.call('admin.updateStaff', sa, { mode: 'CREATE', phone: '55000633', fullName: 'Sara Supervisor', role: 'SUPERVISOR', username: 'sara.super' }, idemKey());
    await t.call('admin.setStaffPassword', sa, { userId: String(supMade.body.userId), password: PW });
    const vctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const v = await vctx.newPage();
    v.on('pageerror', (e: Error) => errors.push(e.message));
    await v.goto(`${webOrigin}/?signin`);
    await v.locator('text=Staff sign-in (email and password)').click();
    await v.locator('[data-qm=staff-login-id]').fill('sara.super');
    await v.locator('input[type=password]').fill(PW);
    await v.getByRole('button', { name: 'Sign in' }).click();
    await v.locator('[data-qm="stock-kpis"]').waitFor({ timeout: 15_000 });
    const menu = await v.evaluate(`Array.from(document.querySelectorAll('.nav-item[data-page]')).map(function (n) { return n.getAttribute('data-page'); }).join(' ')`) as string;
    check(menu === 's-dash s-speed s-transfer s-count s-moves r-sales r-stock', `the supervisor's menu: dashboard, sellers, transfer, count, movements and the two reports (${menu})`);
    check(/All branches/.test((await v.locator('[data-qm="who-branch"]').textContent()) ?? '') && await v.locator('[data-qm="stock-store-card"]').count() === 2, 'the supervisor sees every store, and "All branches" beside their name');
    check(await v.getByRole('button', { name: 'Goods receipt', exact: true }).count() === 0, 'the supervisor has no goods receipt button');
    await v.screenshot({ path: `${OUT}/supervisor-dashboard.png` });
    for (const [page, tagName, pick] of [['r-sales', 'sales-report', 'sales-branch'], ['r-stock', 'stock-report', 'stockrep-store']] as const) {
      await v.locator(`.nav-item[data-page="${page}"]`).click();
      await v.locator(`[data-qm="${tagName}"] table`).waitFor({ timeout: 10_000 });
      check(await v.locator(`[data-qm="${pick}"]`).isVisible(), `the supervisor opens ${tagName} and can choose the branch`);
    }
    // Sales report: as before, with the analysis as a second tab (owner request 2026-12-30).
    await t.deps.pool.query(`insert into public.partner_sales_commissions (vendor_id, sale_group, rate, effective_from) select vendor_id, g, r, date '2020-01-01' from public.branches, (values ('PROTECTION', 0.3), ('PARTS_SERVICE', 0.1)) as x (g, r) where id = 'BR-0001' on conflict do nothing`);
    await v.locator('.nav-item[data-page="r-sales"]').click();
    await v.locator('[data-qm="sales-report"] table').waitFor({ timeout: 10_000 });
    check(await v.locator('[data-qm="sales-tab-sales"]').getAttribute('aria-selected') === 'true', 'the sales report opens first, as before');
    await v.locator('[data-qm="sales-tab-analysis"]').click();
    await v.locator('[data-qm="sales-analysis"] table').waitFor({ timeout: 10_000 });
    const an = (await v.locator('[data-qm="sales-analysis"]').textContent()) ?? '';
    check(/Item cost/.test(an) && /Carrefour commission/.test(an) && /Qatar Mobile GP/.test(an) && /GP %/.test(an) && /Protection and packaging 30%/.test(an) && /not in the GP/.test(an), 'the analysis tab: sales, item cost, commission, GP, GP % and the trade-ins');
    check(await v.locator('[data-qm="sales-report"]').count() === 0, 'one tab at a time');
    await v.screenshot({ path: `${OUT}/sales-analysis.png`, fullPage: true });
    const anFile = v.waitForEvent('download'); await v.locator('[data-qm="report-excel"]').click();
    check(/^sales-analysis-.*xlsx$/.test((await anFile).suggestedFilename()), 'the analysis downloads to Excel');
    await v.locator('[data-qm="analysis-view"]').selectOption('LIST'); await v.locator('[data-qm="sales-analysis"] td:has-text("KSO-")').first().waitFor({ timeout: 10_000 });
    await v.setViewportSize({ width: 390, height: 844 }); await v.screenshot({ path: `${OUT}/sales-analysis-390.png`, fullPage: true }); await v.setViewportSize({ width: 1280, height: 860 });
    for (const page of ['s-speed', 's-count', 's-moves']) { await v.locator(`.nav-item[data-page="${page}"]`).click(); await v.locator('[data-qm="stock-page"]').waitFor({ timeout: 10_000 }); await v.waitForTimeout(300); }
    const qtyAt = async (b: string) => Number((await t.deps.pool.query(`select l.quantity as q from public.kiosk_stock_levels l join public.kiosk_stock_items i on i.id = l.stock_item_id where i.sku = 'SP-S22-BAT' and l.branch_id = $1`, [b])).rows[0]?.q ?? 0);
    const had = [await qtyAt('BR-0001'), await qtyAt('BR-0002')];
    await v.locator('.nav-item[data-page="s-transfer"]').click();
    await v.locator('[data-qm="transfer-from"]').selectOption('BR-0001'); await v.locator('[data-qm="transfer-to"]').selectOption('BR-0002');
    await v.locator('[data-qm="count-scan"]').fill('SP-S22-BAT'); await v.locator('[data-qm="count-scan"]').press('Enter');
    await v.screenshot({ path: `${OUT}/supervisor-transfer.png` });
    await v.locator('[data-qm="transfer-save"]').click();
    await v.waitForTimeout(1200);
    const has = [await qtyAt('BR-0001'), await qtyAt('BR-0002')];
    check(has[0] === had[0]! - 1 && has[1] === had[1]! + 1, `the supervisor transfers an item from one branch to another (${had} to ${has})`);
    await vctx.close();
    // Every print is checked as an A4 PDF: the slip on one page, the terms on the back (two pages at most).
    const pp = await (await browser.newContext()).newPage();
    for (const d of dumps) {
      await pp.setContent(d.html, { waitUntil: 'load' });
      if (d.name.endsWith('-thermal')) {
        const th = await pp.evaluate('Math.ceil(document.body.scrollHeight)') as number;
        writeFileSync(`${OUT}/${d.name}.pdf`, await pp.pdf({ width: '80mm', height: `${th + 4}px`, printBackground: true }));
        check(th > 300 && /CUSTOMER ELIGIBILITY|Customer eligibility/i.test(d.html) && /\u0627\u0644\u0634\u0631\u0648\u0637 \u0648\u0627\u0644\u0623\u062d\u0643\u0627\u0645/.test(d.html), `thermal ${d.name}: one 80 mm strip, terms in English and Arabic (${th}px)`); continue;
      }
      const pdf: Buffer = await pp.pdf({ preferCSSPageSize: true, printBackground: true });
      writeFileSync(`${OUT}/${d.name}.pdf`, pdf);
      const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
      check(pages === (d.name === 'handover' || d.name === 'purchase-order' ? 1 : 2), `print ${d.name}: ${pages} A4 page(s)`);
    }
  } finally {
    await browser.close();
    await t.close();
    web.close();
  }
  for (const r of results) console.log(r);
  if (errors.length) { console.log('BROWSER ERRORS:'); for (const e of errors) console.log(`  ${e}`); }
  if (errors.length || results.some((r) => r.startsWith('FAIL'))) process.exitCode = 1;
}
main().catch((e) => { console.error(`kiosk smoke failed: ${(e as Error).message}`); for (const r of results) console.log(r); process.exit(1); });
