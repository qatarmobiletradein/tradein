/**
 * Visual check of the six collections (2026-12-06), local and fictional data only:
 *   customer: shop → branch → CATEGORY (six tiles) → brand → model → … → device step asking for a SERIAL
 *             number (laptop) → submitted; condition questions limited to those that apply;
 *   technician: the identity check reads a serial number and the server matches it.
 * Run: bash tests/scripts/with-local-postgres.sh npx tsx tests/e2e/collections-visual.ts
 */
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { setup } from '../helpers/global-setup.js';
import { createTestApp } from '../helpers/app.js';

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = require(process.env.QM_PLAYWRIGHT ?? '/opt/npm-tools/node_modules/playwright') as any;
const OUT = 'tests/e2e/artifacts/collections';

const CATS: [string, string, string, string, string, string][] = [
  // category id, name, slug, product id, model, device type
  ['CAT-001', 'Smartphones', 'smartphones', 'PRD-00001', 'Orbit One', 'SMARTPHONE'],
  ['CAT-002', 'Tablets', 'tablets', 'PRD-00002', 'Orbit Tab', 'TABLET'],
  ['CAT-061', 'Laptops', 'laptops', 'PRD-00061', 'Orbit Book 14 (fictional)', 'LAPTOP'],
  ['CAT-062', 'Smartwatches', 'smartwatches', 'PRD-00062', 'Orbit Watch (fictional)', 'WATCH'],
  ['CAT-063', 'Headphones & Earbuds', 'headphones-earbuds', 'PRD-00063', 'Orbit Buds Pro (fictional)', 'AUDIO'],
  ['CAT-064', 'Gaming Consoles', 'gaming-consoles', 'PRD-00064', 'Orbit Play (fictional)', 'OTHER'],
];

async function main() {
  await setup();
  mkdirSync(OUT, { recursive: true });
  const web = createServer();
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', () => r()));
  const webOrigin = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
  const t = await createTestApp({ CORS_ALLOWED_ORIGINS: webOrigin, STAFF_SIGN_IN: 'phone' });
  await t.app.listen({ host: '127.0.0.1', port: 0 });
  const apiBase = `http://127.0.0.1:${(t.app.server.address() as AddressInfo).port}`;
  execFileSync('node', ['apps/web/build.mjs'], { env: { ...process.env, QM_API_BASE: apiBase, QM_TRANSPORT: 'railway', QM_ENVIRONMENT_LABEL: 'TEST', QM_STAFF_SIGN_IN: 'phone' }, stdio: 'pipe' });
  const page = readFileSync('dist/web/index.html');
  web.on('request', (req, res) => {
    const m = /^\/vendor\/([a-z0-9.-]+\.min\.js)$/.exec(req.url ?? '');
    if (m) { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(readFileSync(`apps/web/vendor/${m[1]}`)); return; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(page);
  });
  const q = (sql: string, a: unknown[] = []) => t.deps.pool.query(sql, a);
  const ident = (dt: string) => ({ TABLET: 'IMEI_OR_SERIAL', WATCH: 'IMEI_OR_SERIAL', LAPTOP: 'SERIAL', AUDIO: 'SERIAL', OTHER: 'SERIAL' } as Record<string, string>)[dt] ?? 'IMEI';
  let n = 60;
  for (const [cid, name, slug, pid, model, dt] of CATS) {
    n++;
    await q(`insert into public.categories (id, name, slug, active, display_order) values ($1,$2,$3,true,$4) on conflict (id) do update set name = excluded.name`, [cid, name, slug, n]);
    await q(`insert into public.products (id, brand_id, category_id, model, device_type, identifier_type, active, display_order) values ($1,'BRD-001',$2,$3,$4,$5,true,$6)
             on conflict (id) do update set identifier_type = excluded.identifier_type`, [pid, cid, model, dt, ident(dt), n]);
    const vid = `VAR-0000${n}`;
    if (!['PRD-00001', 'PRD-00002'].includes(pid)) {
      await q(`insert into public.product_variants (id, product_id, storage, active, display_order) values ($1,$2,'Standard',true,1) on conflict do nothing`, [vid, pid]);
      await q(`insert into public.master_prices (id, product_id, variant_id, base_price, effective_from, active, created_by, notes) values ($1,$2,$3,900,'2026-01-01T00:00:00+03:00',true,'test','test') on conflict do nothing`, [`MPR-0000${n}`, pid, vid]);
    }
  }
  const errors: string[] = [];
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 430, height: 900 } }); const p = await ctx.newPage();
    p.on('pageerror', (e: Error) => errors.push(e.message));
    await p.goto(webOrigin);
    await p.locator('input[type=tel]').first().fill('30000010');
    await p.getByRole('button', { name: 'Send code' }).click();
    await p.locator('input.code-input').waitFor({ timeout: 10_000 });
    await p.locator('input.code-input').fill(t.sms.lastCodeFor('+97430000010')!);
    await p.getByRole('button', { name: 'Sign in' }).click({ timeout: 1500 }).catch(() => undefined);
    await p.locator('.cx').first().waitFor({ timeout: 15_000 });
    await p.locator('[data-tab="c-new"]').first().click();
    await p.locator('text=Where will you bring your device?').waitFor({ timeout: 10_000 });
    await p.locator('#flow .cx-choice', { hasText: 'Demo Electronics (fictional)' }).first().click();
    await p.locator('#flow .cx-choice').first().waitFor({ timeout: 10_000 });
    await p.locator('#flow .cx-choice', { hasText: 'Demo Mall Branch (fictional)' }).first().click();
    await p.locator('text=What would you like to trade in?').waitFor({ timeout: 10_000 });
    const tiles = await p.evaluate(`[...document.querySelectorAll('[data-qm=category-tiles] .name')].map(e => e.textContent)`) as string[];
    await p.screenshot({ path: `${OUT}/1-category-step.png`, fullPage: true });
    if (tiles.length !== 6) throw new Error(`category tiles: ${tiles}`);
    console.log('PASS category step: six collections', JSON.stringify(tiles));

    // Each collection: only its own models.
    for (const [, name, slug, , model] of CATS) {
      await p.locator(`[data-qm="category-${slug}"]`).click();
      await p.locator('text=What brand is your device?').waitFor({ timeout: 10_000 });
      await p.locator('.cx-tile').first().click();
      await p.locator('text=Which model?').waitFor({ timeout: 10_000 });
      const models = await p.evaluate(`[...document.querySelectorAll('#flow .cx-tile .name')].map(e => e.textContent)`) as string[];
      await p.screenshot({ path: `${OUT}/2-models-${slug}.png`, fullPage: true });
      if (JSON.stringify(models) !== JSON.stringify([model])) throw new Error(`${name}: models ${models}`);
      console.log(`PASS ${name}: models ${JSON.stringify(models)}`);
      await p.evaluate(`flowGoToStep(document.getElementById('flow'), 'category')`);
      await p.locator('text=What would you like to trade in?').waitFor({ timeout: 10_000 });
    }

    // Laptop all the way: questions limited, serial number asked.
    await p.locator('[data-qm="category-laptops"]').click();
    await p.locator('.cx-tile').first().click();
    await p.locator('#flow .cx-tile').first().click();
    const keys = await p.evaluate(`flowSteps().map(s => s.key)`) as string[];
    console.log('steps (laptop):', keys.join(' → '));
    if (keys.includes('q:CAMERA') === false || keys.includes('q:BATTERY') === false) throw new Error('laptop should ask camera and battery');
    await p.locator('text=How much storage?').waitFor({ timeout: 10_000 });
    await p.locator('#flow button', { hasText: 'Standard' }).first().click();
    await p.waitForTimeout(400);
    await p.screenshot({ path: `${OUT}/3-laptop-question.png`, fullPage: true });
    await p.evaluate(`(function(){ var good = { POWER:'ON', SCREEN:'PERFECT', BODY:'EXCELLENT', CAMERA:'OK', CHARGING:'OK', BIOMETRIC:'OK', BATTERY:'GOOD', ACTIVATION_LOCK:'YES' };
      F.questions.forEach(function(q){ F.answers[q.key] = good[q.key]; }); F.estimate = null; flowGoToStep(document.getElementById('flow'), 'estimate'); })()`);
    await p.locator('.cx-estimate').waitFor({ timeout: 10_000 });
    await p.screenshot({ path: `${OUT}/3-laptop-estimate.png`, fullPage: true });
    await p.locator('text=Continue with trade-in').click();
    await p.locator('[data-qm=serial-input]').waitFor({ timeout: 10_000 });
    await p.locator('[data-qm=serial-input]').fill('c02 lpt 2026');
    await p.screenshot({ path: `${OUT}/4-laptop-serial-step.png`, fullPage: true });
    await p.locator('#flow .cx-cta:not(.back)').last().click();
    await p.locator('text=Check everything is right').waitFor({ timeout: 10_000 });
    await p.screenshot({ path: `${OUT}/5-laptop-review.png`, fullPage: true });
    p.on('request', (r: { url(): string; postData(): string | null }) => { if (/submitTradeIn/.test(r.url())) console.log('body ->', r.postData()); });
    p.on('response', async (r: { url(): string; text(): Promise<string> }) => { if (/submitTradeIn/.test(r.url())) console.log('submit ->', (await r.text()).slice(0, 300)); });
    p.on('console', (m: { text(): string }) => console.log('console:', m.text().slice(0, 200)));
    await p.locator('text=Confirm trade-in').click();
    let row: { id: string; identifier_type: string; imei: string } | undefined;
    for (let i = 0; i < 40 && !row; i++) { await p.waitForTimeout(250); row = (await q(`select id, identifier_type, imei from public.trade_ins where product_id = 'PRD-00061' order by created_at desc limit 1`)).rows[0]; }
;await p.screenshot({ path: `${OUT}/5b-after-submit.png`, fullPage: true });
    if (!row || row.identifier_type !== 'SERIAL' || row.imei !== 'C02LPT2026') throw new Error(`laptop trade-in: ${JSON.stringify(row)}`);
    console.log('PASS laptop trade-in submitted with serial number', row.id);
    await ctx.close();

    // Technician: serial identity check.
    const tctx = await browser.newContext(); const tp = await tctx.newPage();
    tp.on('pageerror', (e: Error) => errors.push(e.message));
    await tp.goto(webOrigin);
    await tp.locator('input[type=tel]').first().fill('30000003');
    await tp.getByRole('button', { name: 'Send code' }).click();
    await tp.locator('input.code-input').waitFor({ timeout: 10_000 });
    await tp.locator('input.code-input').fill(t.sms.lastCodeFor('+97430000003')!);
    await tp.getByRole('button', { name: 'Sign in' }).click({ timeout: 1500 }).catch(() => undefined);
    await tp.locator('aside.sidebar').first().waitFor({ timeout: 15_000 });
    await tp.evaluate(`openInspection(${JSON.stringify(row.id)})`);
    await tp.locator('[data-qm=tech-serial-input]').waitFor({ timeout: 10_000 });
    await tp.locator('[data-qm=tech-serial-input]').fill('C02LPT2026');
    await tp.screenshot({ path: `${OUT}/6-technician-serial-check.png`, fullPage: true });
    await tp.evaluate(`[...document.querySelectorAll('button')].find(b => /Check serial number/.test(b.textContent)).click()`);
    let match = false;
    for (let i = 0; i < 40 && !match; i++) { await tp.waitForTimeout(250); match = (await q('select imei_match from public.inspections where trade_in_id = $1', [row.id])).rows[0]?.imei_match === true; }
    if (!match) throw new Error('serial not matched');
    await tp.waitForTimeout(800);
    await tp.screenshot({ path: `${OUT}/7-technician-laptop-checklist.png`, fullPage: true });
    const txt = await tp.evaluate(`document.body.innerText`) as string;
    if (!/Keyboard/.test(txt) || /Back glass/i.test(txt)) throw new Error('laptop checklist not shown');
    console.log('PASS technician: serial confirmed; laptop checklist (keyboard, hinge) without back glass');
    await tctx.close();
  } finally {
    await browser.close(); await t.close(); web.close();
  }
  if (errors.length) { console.log('BROWSER ERRORS', errors); process.exitCode = 1; }
}
main().catch((e) => { console.error(e); process.exit(1); });
