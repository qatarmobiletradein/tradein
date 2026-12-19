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
import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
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
  const sa = await t.tokenFor('USR-00001');
  const made = await t.call('admin.updateStaff', sa, { mode: 'CREATE', phone: '55000611', fullName: 'Kiosk Admin', role: 'KIOSK_ADMIN', vendorId: 'VND-001', branchId: 'BR-0001', username: 'kiosk.admin' }, idemKey());
  const agentId = String(made.body.userId);
  const set = await t.call('admin.setStaffPassword', sa, { userId: agentId, password: PW });
  check(made.status === 200 && set.status === 200, `the owner adds the kiosk admin and sets the password (${made.status}/${set.status})`);
  // The demo partner pays like Carrefour: MY CLUB credit only.
  await t.deps.pool.query(`delete from public.vendor_payout_methods where vendor_id = 'VND-001'`);
  await t.deps.pool.query(`insert into public.vendor_payout_methods (vendor_id, method, enabled, display_order, updated_by) values ('VND-001', 'CARREFOUR_CLUB_CREDIT', true, 1, 'test')`);

  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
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
    await p.locator('[data-qm="kiosk-tradein"]').waitFor({ timeout: 10_000 });
    await p.locator('.kq-place b', { hasText: 'Demo Mall Branch' } as never).waitFor({ timeout: 10_000 });
    const tiles = await p.locator('.kq-tile').count();
    check(tiles === 4, `the kiosk home shows the four tiles (${tiles})`);
    await p.screenshot({ path: `${OUT}/home.png` });

    await p.locator('[data-qm="kiosk-tradein"]').click();
    await p.locator('[data-qm="kiosk-phone"]').fill('55000888');
    await p.locator('[data-qm="kiosk-find"]').click();
    await p.locator('[data-qm="kiosk-name"]').waitFor({ timeout: 10_000 });
    await p.screenshot({ path: `${OUT}/customer.png` });
    await p.locator('[data-qm="kiosk-name"]').fill('Counter Customer');
    await p.locator('[data-qm="kiosk-register"]').click();
    await p.locator('#flow').waitFor({ timeout: 10_000 });

    // The device screens only (no customer questions, no estimate, no shop or branch), then "Start inspection".
    let ready = false; let sawShop = false; let sawQuestions = false;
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
    check(await p.getByText('Inspected by Kiosk Admin').count() > 0, 'the inspection shows the staff member\'s name');
    await p.waitForTimeout(500);
    const imeiOk = (await t.deps.pool.query(`select i.imei_match from public.inspections i join public.trade_ins t on t.id = i.trade_in_id join public.customers c on c.id = t.customer_id where c.phone like '%55000888'`)).rows[0]?.imei_match;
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
    const photos = (await t.deps.pool.query(`select count(*)::int as n from public.inspection_photos ph join public.trade_ins t on t.inspection_id = ph.inspection_id join public.customers c on c.id = t.customer_id where c.phone like '%55000888'`)).rows[0].n;
    check(photos >= 2, `the photographs are uploaded (${photos})`);
    await p.getByRole('button', { name: 'Review and complete' }).click();
    await p.getByRole('button', { name: 'Finish inspection' }).click();

    // The customer's approval at the counter (the admin lowers the value with a reason).
    await p.locator('[data-qm="kiosk-approval"] [data-qm="kiosk-adjust"]').waitFor({ timeout: 15_000 });
    check(await p.getByText('Kiosk Admin', { exact: true }).count() > 0, 'the approval shows who inspected');
    await p.screenshot({ path: `${OUT}/approval.png`, fullPage: true });
    await p.locator('[data-qm="kiosk-adjust"]').fill('-100');
    await p.locator('[data-qm="kiosk-adjust-reason"]').fill('Scratched frame');
    await p.locator('[data-qm="kiosk-agree"]').click();
    // The technical report and the receipt print separately (owner request 2026-12-19), and the acknowledgement to sign.
    await p.locator('[data-qm="kiosk-print-receipt"]').waitFor({ timeout: 15_000 });
    await p.locator('[data-qm="kiosk-print-receipt"]').click();
    await p.locator('#qmdoc-overlay').waitFor({ timeout: 15_000 });
    check(true, 'the receipt opens for printing on its own');
    await p.screenshot({ path: `${OUT}/receipt.png` });
    await p.keyboard.press('Escape');
    await p.locator('[data-qm="kiosk-print-report"]').click();
    await p.locator('#qmdoc-overlay').waitFor({ timeout: 15_000 });
    check(true, 'the technical report opens for printing on its own');
    await p.keyboard.press('Escape');
    if (await p.locator('#qmdoc-overlay').count()) await p.evaluate('window.QMDocs && window.QMDocs.close()');
    await p.locator('[data-qm="kiosk-again"]').waitFor({ timeout: 10_000 });
    check(['kiosk.submitTradeIn', 'tech.openInspection', 'kiosk.inspectionDone', 'kiosk.finishTradeIn'].every((c) => calls.includes(c)) && !calls.includes('tech.submitOffer'),
      'submit → inspection → inspectionDone → finishTradeIn; nothing to an owner');
    const row = (await t.deps.pool.query(`select t.channel, t.branch_id, t.created_by_staff, t.device_received, t.status, t.manual_adjustment::text as adj,
      t.owner_approved_at is not null as approved from public.trade_ins t join public.customers c on c.id = t.customer_id where c.phone like '%55000888'`)).rows;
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
    await p.locator('[data-qm="kiosk-phone"]').fill('55000888');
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

    // Phase 2: the store, a repair job card and a screen-protection sale (owner request 2026-12-18).
    const glass = String((await t.call('admin.saveKioskStockItem', sa, { section: 'PROTECTION', name: 'Tempered glass', sku: '6290000000017', sellPrice: 40 })).body.stockItemId);
    await t.call('admin.saveKioskServiceItem', sa, { service: 'SCREEN_PROTECTION', name: 'Glass protector fitted', price: 60, stockItemId: glass, warrantyDays: 30 });
    await p.locator('[data-qm="kiosk-store"]').click();
    await p.locator('[data-qm="store-spare_parts"]').click();
    await p.locator('[data-qm="store-new"]').click();
    await p.locator('[data-qm="stock-name"]').fill('iPhone 13 screen');
    await p.locator('[data-qm="stock-price"]').fill('350');
    await p.getByRole('button', { name: 'Save', exact: true }).last().click();
    await p.locator('[data-qm="store-receive"]').first().waitFor({ timeout: 10_000 });
    await p.locator('[data-qm="store-receive"]').first().click();
    await p.locator('[data-qm="store-qty"]').fill('2');
    await p.getByRole('button', { name: 'Save', exact: true }).last().click();
    await p.waitForTimeout(800);
    await p.locator('[data-qm="store-protection"]').click();
    await p.locator('[data-qm="store-receive"]').first().waitFor({ timeout: 10_000 });
    await p.locator('[data-qm="store-receive"]').first().click();
    await p.locator('[data-qm="store-qty"]').fill('5');
    await p.getByRole('button', { name: 'Save', exact: true }).last().click();
    await p.waitForTimeout(800);
    await p.screenshot({ path: `${OUT}/store.png`, fullPage: true });
    // The three store tabs sit side by side on a phone too.
    const vp = p.viewportSize();
    await p.setViewportSize({ width: 390, height: 844 });
    await p.waitForTimeout(300);
    const tops = await p.locator('.ks-tabs .btn').evaluateAll((bs: { getBoundingClientRect(): { top: number } }[]) => bs.map((b) => Math.round(b.getBoundingClientRect().top)));
    check(tops.length === 3 && new Set(tops).size === 1, `390px: the three store tabs side by side (${tops})`);
    await p.screenshot({ path: `${OUT}/store-390.png` });
    if (vp) await p.setViewportSize(vp);
    const lv = (await t.deps.pool.query(`select s.name, l.quantity from public.kiosk_stock_levels l join public.kiosk_stock_items s on s.id = l.stock_item_id where l.branch_id = 'BR-0001' order by l.quantity`)).rows;
    check(JSON.stringify(lv) === JSON.stringify([{ name: 'iPhone 13 screen', quantity: 2 }, { name: 'Tempered glass', quantity: 5 }]), `store: a spare part added, stock received (${JSON.stringify(lv)})`);

    // Barcode stock count (owner request 2026-12-18): a scanner types the code and Enter; 6 glasses on the shelf, one unknown code.
    await p.locator('[data-qm="store-count"]').click();
    for (const code of ['6290000000017', '6290000000017', '6290000000017', '6290000000017', '6290000000017', '6290000000017', '999']) {
      await p.locator('[data-qm="count-scan"]').fill(code); await p.locator('[data-qm="count-scan"]').press('Enter');
    }
    const countText = await p.locator('.kq-card p.soft').first().textContent();
    check(/1 of 1 items scanned · 1 difference · 1 unknown barcode/.test(countText ?? ''), `stock count: scans counted, the difference and the unknown code shown (${countText})`);
    await p.screenshot({ path: `${OUT}/stock-count.png`, fullPage: true });
    await p.locator('[data-qm="count-apply"]').click();
    await p.getByRole('button', { name: 'Apply', exact: true }).last().click();
    await p.locator('[data-qm="store-count"]').waitFor({ timeout: 10_000 });
    const gc = (await t.deps.pool.query(`select quantity from public.kiosk_stock_levels where stock_item_id = $1`, [glass])).rows[0];
    const gm = (await t.deps.pool.query(`select change, note from public.kiosk_stock_moves where stock_item_id = $1 order by id desc limit 1`, [glass])).rows[0];
    check(gc.quantity === 6 && gm.change === 1 && gm.note === 'Stock count', `stock count applied by the kiosk admin as a recorded correction (${gc.quantity} / ${JSON.stringify(gm)})`);

    // Handover to Qatar Mobile (owner request 2026-12-18): confirm, receipt with the storekeeper's name and a QR code.
    await p.locator('[data-qm="store-received_devices"]').click();
    await p.locator('[data-qm="store-handover"]').click();
    await p.locator('[data-qm="handover-storekeeper"]').fill('Rauf Store');
    await p.locator('[data-qm="handover-confirm"]').click();
    await p.getByRole('button', { name: 'Confirm', exact: true }).last().click();
    await p.locator('[data-qm="kiosk-print-handover"]').waitFor({ timeout: 10_000 });
    const hf = p.frameLocator('[data-qm="kiosk-print-handover"] iframe');
    const hText = await hf.locator('body').textContent();
    const hQr = await hf.locator('[data-qm="handover-qr"] svg').count();
    check(/Stock handover receipt/.test(hText ?? '') && /Rauf Store/.test(hText ?? '') && hQr === 1, `handover receipt: storekeeper to sign, reference QR (${hQr})`);
    await p.screenshot({ path: `${OUT}/handover-receipt.png` });
    await p.getByRole('button', { name: 'Close', exact: true }).last().click();
    const left = (await t.deps.pool.query(`select count(*)::int as n from public.trade_ins where branch_id = 'BR-0001' and device_received and collected_at is null`)).rows[0].n;
    check(left === 0, `handed over: no device left in the kiosk store (${left})`);

    // Repair job card.
    await p.locator('.kq-back').first().click();
    await p.locator('[data-qm="kiosk-repair"]').click();
    await p.locator('[data-qm="repair-new"]').click();
    await p.locator('[data-qm="kiosk-phone"]').fill('55000888');
    await p.locator('[data-qm="kiosk-find"]').click();
    await p.locator('[data-qm="kiosk-continue"]').click();
    await p.locator('[data-qm="repair-device"]').fill('iPhone 13');
    await p.locator('[data-qm="repair-imei"]').fill('356938035643809');
    await p.locator('[data-qm="repair-complaint"]').fill('Screen cracked, touch not responding');
    await p.locator('[data-qm="repair-open"]').click();
    await p.locator('[data-qm="kiosk-print-order"]').waitFor({ timeout: 10_000 });
    const jobQr = await p.frameLocator('[data-qm="kiosk-print-order"] iframe').locator('[data-qm="order-qr"] svg').count().catch(() => 0);
    check(jobQr === 1, `the job card carries a reference QR code (${jobQr})`);
    await p.screenshot({ path: `${OUT}/jobcard-print.png` });
    await p.getByRole('button', { name: 'Close', exact: true }).last().click();
    await p.locator('[data-qm="repair-diagnose"]').click();
    await p.locator('[data-qm="repair-diagnosis"]').fill('Display assembly damaged');
    await p.locator('[data-qm="repair-labour"]').fill('100');
    await p.locator('[data-qm="repair-add-part"]').waitFor({ timeout: 10_000 });
    await p.locator('[data-qm="repair-add-part"]').click();
    const opt = await p.locator('[data-qm="repair-part"] option').nth(1).getAttribute('value');
    await p.locator('[data-qm="repair-part"]').selectOption(opt!);
    await p.screenshot({ path: `${OUT}/diagnose.png`, fullPage: true });
    await p.locator('[data-qm="repair-save-diagnosis"]').click();
    await p.locator('[data-qm="kiosk-print-order"]').waitFor({ timeout: 10_000 });
    await p.getByRole('button', { name: 'Close', exact: true }).last().click();
    await p.locator('[data-qm="repair-agree"]').click();
    await p.locator('[data-qm="repair-ready"]').click();
    await p.locator('[data-qm="repair-deliver"]').click();
    await p.locator('[data-qm="repair-pay"]').selectOption('CASH');
    await p.getByRole('button', { name: 'Delivered and paid' }).click();
    await p.locator('[data-qm="kiosk-print-order"]').waitFor({ timeout: 10_000 });
    await p.screenshot({ path: `${OUT}/invoice-print.png` });
    await p.getByRole('button', { name: 'Close', exact: true }).last().click();
    const job = (await t.deps.pool.query(`select status, total::text as total, payment_method, diagnosis from public.kiosk_orders where service = 'REPAIR'`)).rows;
    const part = (await t.deps.pool.query(`select l.quantity from public.kiosk_stock_levels l join public.kiosk_stock_items s on s.id = l.stock_item_id where s.name = 'iPhone 13 screen'`)).rows[0];
    check(job.length === 1 && job[0].status === 'DELIVERED' && Number(job[0].total) === 450 && job[0].payment_method === 'CASH' && part.quantity === 1,
      `repair job card: problem → diagnosis (labour 100 + part 350) → agreed → ready → delivered, cash; the part left the store (${JSON.stringify(job)} / ${part.quantity})`);
    await p.screenshot({ path: `${OUT}/jobcard.png`, fullPage: true });

    // Screen-protection sale.
    await p.locator('.kq-back').first().click();
    await p.locator('.kq-back').first().click();
    await p.locator('[data-qm="kiosk-protection"]').click();
    await p.locator('[data-qm="protection-new"]').click();
    await p.locator('[data-qm="kiosk-phone"]').fill('55000888');
    await p.locator('[data-qm="kiosk-find"]').click();
    await p.locator('[data-qm="kiosk-continue"]').click();
    await p.locator('[data-qm="protection-qty"]').first().fill('2');
    await p.locator('[data-qm="protection-pay"]').selectOption('CARD');
    await p.locator('[data-qm="protection-complete"]').click();
    await p.locator('[data-qm="kiosk-print-order"]').waitFor({ timeout: 10_000 });
    await p.getByRole('button', { name: 'Close', exact: true }).last().click();
    const sale = (await t.deps.pool.query(`select status, total::text as total, payment_method from public.kiosk_orders where service = 'SCREEN_PROTECTION'`)).rows;
    const gl = (await t.deps.pool.query(`select quantity from public.kiosk_stock_levels where stock_item_id = $1`, [glass])).rows[0];
    check(sale.length === 1 && sale[0].status === 'COMPLETED' && Number(sale[0].total) === 120 && sale[0].payment_method === 'CARD' && gl.quantity === 4,
      `screen protection: 2 × 60 by card; the glass left the store (${JSON.stringify(sale)} / ${gl.quantity})`);
    await p.screenshot({ path: `${OUT}/sale.png`, fullPage: true });
    await p.locator('.kq-top a').first().click();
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
    await p.locator('[data-qm="kiosk-staff"]').waitFor({ timeout: 10_000 });

    // Kiosk staff: add an agent and set the password.
    await p.setViewportSize({ width: 1024, height: 768 });
    await p.locator('[data-qm="kiosk-staff"]').click();
    await p.locator('[data-qm="kiosk-staff-add"]').click();
    await p.locator('[data-qm="kiosk-staff-name"]').fill('Counter Agent');
    await p.locator('[data-qm="kiosk-staff-phone"]').fill('55000612');
    await p.locator('[data-qm="kiosk-staff-username"]').fill('counter.agent');
    await p.getByRole('button', { name: 'Add', exact: true }).click();
    await p.locator('[data-qm="kiosk-staff-password"]').first().waitFor({ timeout: 10_000 });
    await p.locator('[data-qm="kiosk-staff-password"]').first().click();
    await p.locator('[data-qm="kiosk-staff-newpw"]').fill('Counter-Agent-2026');
    await p.getByRole('button', { name: 'Set password', exact: true }).last().click();
    await p.waitForTimeout(800);
    await p.screenshot({ path: `${OUT}/staff.png` });
    const agentRow = (await t.deps.pool.query(`select role, branch_id, auth_user_id is not null as has_login from public.app_users where username = 'counter.agent'`)).rows[0];
    check(!!agentRow && agentRow.role === 'KIOSK_AGENT' && agentRow.branch_id === 'BR-0001' && agentRow.has_login === true,
      `the admin added a kiosk agent at this kiosk and set the password (${JSON.stringify(agentRow)})`);

    await p.locator('[data-qm="kiosk-signout"]').click();
    await p.locator('[data-qm="kiosk-signin"]').waitFor({ timeout: 10_000 });
    check(true, 'sign-out returns to the kiosk sign-in');
    await p.locator('[data-qm="staff-login-id"]').fill('counter.agent');
    await p.locator('input[type=password]').fill('Counter-Agent-2026');
    await p.getByRole('button', { name: 'Sign in' }).click();
    await p.locator('[data-qm="kiosk-tradein"]').waitFor({ timeout: 10_000 });
    check(await p.locator('[data-qm="kiosk-staff"]').count() === 0, 'the agent signs in; no staff screen for an agent');
    await ctx.close();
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
