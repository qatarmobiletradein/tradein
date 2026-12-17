/**
 * The public website (owner request 2026-12-16), against a throwaway local API:
 *   - a visitor with no session gets the website (header, partners, the four steps, footer), not a sign-in card;
 *   - the four steps sit on one line on every width, and no width scrolls sideways;
 *   - "Start trade-in" runs the real flow on live data, the estimate comes from public.estimate;
 *   - "Confirm trade-in" opens the sign-in / create-account pop-up; creating an account submits the trade-in
 *     and opens the customer portal; ?signin still opens the sign-in screen directly.
 *
 *   QM_PLAYWRIGHT=playwright bash tests/scripts/with-local-postgres.sh npx tsx tests/e2e/website-smoke.ts
 */
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { setup } from '../helpers/global-setup.js';
import { createTestApp } from '../helpers/app.js';

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = require(process.env.QM_PLAYWRIGHT ?? '/opt/npm-tools/node_modules/playwright') as any;
const results: string[] = [];
const errors: string[] = [];
const OUT = 'tests/e2e/artifacts/website';
const PH1 = 'data:image/webp;base64,' + readFileSync('apps/web/catalog/iphone-17-pro-max.webp').toString('base64');
const PH2 = 'data:image/webp;base64,' + readFileSync('apps/web/catalog/galaxy-s26-ultra.webp').toString('base64');
const check = (okay: boolean, what: string) => { results.push(`${okay ? 'PASS' : 'FAIL'} ${what}`); };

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

  const browser = await chromium.launch();
  try {
    // Every width: the website, one line of steps, nothing sideways.
    for (const [w, h] of [[320, 740], [390, 844], [768, 1024], [1280, 860]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } });
      const p = await ctx.newPage();
      p.on('pageerror', (e: Error) => errors.push(`${w}: ${e.message}`));
      await p.goto(webOrigin);
      await p.locator('[data-qm="website"]').waitFor({ timeout: 10_000 });
      await p.locator('[data-qm="site-partner"]').first().waitFor({ timeout: 10_000 });
      const m = await p.evaluate(`(() => ({
        tops: [...document.querySelectorAll('.qs-how .qs-step')].map(e => Math.round(e.getBoundingClientRect().top)),
        over: document.documentElement.scrollWidth - innerWidth,
        auth: !!document.querySelector('.auth-card'), partners: document.querySelectorAll('[data-qm=site-partner]').length }))()`) as { tops: number[]; over: number; auth: boolean; partners: number };
      check(!m.auth && m.partners >= 1, `${w}px: the website, not a sign-in card (${m.partners} partners)`);
      check(m.tops.length === 4 && new Set(m.tops).size === 1, `${w}px: the four steps on one line`);
      check(m.over <= 0, `${w}px: no sideways scroll (${m.over})`);
      await p.screenshot({ path: `${OUT}/home-${w}.png`, fullPage: true });
      // The banner with three phone pictures, as on the live catalogue (the test catalogue has none).
      await p.evaluate(`(() => { const art = document.querySelector('.qs-bart'); const row = document.createElement('div'); row.className = 'qs-phones';
        [\`${PH1}\`, \`${PH2}\`].forEach((src) => { const i = document.createElement('img'); i.src = src; row.appendChild(i); });
        art.querySelector('.qs-mark')?.remove(); art.insertBefore(row, art.firstChild); })()`);
      await p.waitForTimeout(150);
      const bo = await p.evaluate(`document.documentElement.scrollWidth - innerWidth`) as number;
      check(bo <= 0, `${w}px: banner with phones, no sideways scroll (${bo})`);
      await p.locator('[data-qm="site-banner"]').screenshot({ path: `${OUT}/banner-${w}.png` });
      // The header: kiosk link, light/dark switch; dark stays without sideways scroll.
      const kh = await p.evaluate(`document.querySelector('[data-qm=site-kiosk]')?.getAttribute('href')`);
      check(kh === '/kiosk', `${w}px: kiosk link in the header`);
      await p.locator('[data-qm="site-theme"]').click();
      const th = await p.evaluate(`[document.documentElement.getAttribute('data-theme'), document.documentElement.scrollWidth - innerWidth]`) as [string, number];
      check(th[0] === 'dark' && th[1] <= 0, `${w}px: dark mode (${th[0]}, ${th[1]})`);
      await p.screenshot({ path: `${OUT}/home-${w}-dark.png`, fullPage: false });
      await p.evaluate(`window.scrollTo(0, 700)`); await p.waitForTimeout(200);
      const hd = await p.evaluate(`(() => { const h = document.querySelector('.qs-head'); return [h.getBoundingClientRect().top, getComputedStyle(h).backgroundColor, h.classList.contains('scrolled')]; })()`) as [number, string, boolean];
      check(hd[0] === 0 && /rgba\(.*0\.\d+\)/.test(hd[1]) && hd[2], `${w}px: header stays on top, translucent (${hd[1]})`);
      await p.screenshot({ path: `${OUT}/home-${w}-dark-scrolled.png`, fullPage: false });
      await ctx.close();
    }

    // The whole trade-in as a visitor, then the pop-up, then an account.
    const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e: Error) => errors.push(e.message));
    p.on('console', (m: { type(): string; text(): string }) => { if (m.type() === 'error' && !/favicon|status of 4\d\d/.test(m.text())) errors.push(m.text()); });
    const calls: string[] = [];
    p.on('request', (r: { url(): string }) => { const u = r.url(); if (u.includes('/v1/actions/')) calls.push(u.split('/v1/actions/')[1]!); });
    await p.goto(webOrigin);
    await p.locator('[data-qm="site-start"]').click();
    await p.locator('#flow').waitFor({ timeout: 10_000 });

    let reviewed = false;
    for (let i = 0; i < 40 && !reviewed; i++) {
      await p.waitForTimeout(250);
      const s = await p.evaluate(`(() => {
        const f = document.querySelector('#flow');
        const btns = [...f.querySelectorAll('button')].map(b => b.textContent.trim());
        return { review: btns.includes('Confirm trade-in'), imei: !!f.querySelector('input.imei-input'),
          choices: f.querySelectorAll('.cx-choice, .cx-pills button, .cx-tile').length,
          on: f.querySelectorAll('.cx-choice.on, .cx-pills button.on, .cx-tile.on, .cx-pills button[aria-pressed=true]').length,
          cont: (() => { const c = [...f.querySelectorAll('.cx-cta:not(.back)')].find(b => !b.disabled && /Continue|See|Next|Get/i.test(b.textContent)); return c ? c.textContent.trim() : ''; })() };
      })()`) as { review: boolean; imei: boolean; choices: number; on: number; cont: string };
      if (s.review) { reviewed = true; break; }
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
    check(reviewed, 'a visitor reaches the review screen on live data');
    check(calls.includes('public.estimate') && !calls.includes('customer.estimate'), 'the estimate came from public.estimate');
    await p.screenshot({ path: `${OUT}/review.png`, fullPage: true });

    await p.getByRole('button', { name: 'Confirm trade-in' }).click();
    await p.locator('.qs-pop .auth-card').waitFor({ timeout: 10_000 });
    check(!calls.includes('customer.submitTradeIn'), 'nothing is submitted before the customer signs in');
    await p.screenshot({ path: `${OUT}/popup.png` });
    // Closing keeps the flow.
    await p.locator('.qs-pop .qs-px').click();
    check(await p.locator('.qs-pop').count() === 0 && await p.getByRole('button', { name: 'Confirm trade-in' }).count() === 1, 'closing the pop-up keeps the review screen');

    await p.getByRole('button', { name: 'Confirm trade-in' }).click();
    await p.locator('.qs-pop [data-qm="cust-register-open"]').click();
    await p.locator('[data-qm="reg-name"]').fill('Website Customer');
    await p.locator('[data-qm="reg-phone"]').fill('55508888');
    await p.locator('[data-qm="reg-password"]').fill('Website-2026');
    await p.locator('[data-qm="reg-password2"]').fill('Website-2026');
    await p.locator('.qs-pop input[type=checkbox]').last().check();
    await p.locator('[data-qm="reg-send"]').click();
    await p.locator('.modal h3', { hasText: 'Trade-in submitted' } as never).waitFor({ timeout: 15_000 });
    check(calls.includes('customer.submitTradeIn'), 'creating the account submits the trade-in');
    const n = (await t.deps.pool.query(`select count(*)::int as n from public.trade_ins t join public.customers c on c.id = t.customer_id where c.phone like '%55508888'`)).rows[0].n;
    check(n === 1, `the trade-in is stored under the new account (${n})`);
    check(await p.locator('.cx-top').count() === 1, 'the customer portal opens');
    await p.screenshot({ path: `${OUT}/submitted.png` });
    await ctx.close();

    const c2 = await browser.newContext(); const p2 = await c2.newPage();
    await p2.goto(`${webOrigin}/?signin`);
    await p2.locator('.auth-card').waitFor({ timeout: 10_000 });
    check(await p2.locator('[data-qm="website"]').count() === 0, '?signin opens the sign-in screen directly');
    await c2.close();
  } finally {
    await browser.close();
    await t.close();
    web.close();
  }
  for (const r of results) console.log(r);
  if (errors.length) { console.log('BROWSER ERRORS:'); for (const e of errors) console.log(`  ${e}`); }
  if (errors.length || results.some((r) => r.startsWith('FAIL'))) process.exitCode = 1;
}
main().catch((e) => { console.error(`website smoke failed: ${(e as Error).message}`); for (const r of results) console.log(r); process.exit(1); });
