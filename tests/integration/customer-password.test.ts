/**
 * Customers sign in with a password (CUSTOMER_SIGN_IN=password, owner decision 2026-12-14): the SMS code
 * only verifies the number at registration and when a password is set or reset; an ordinary sign-in is
 * mobile number (or the optional email) + password. Terms acceptance is recorded at registration and with
 * the offer. Supabase Auth is the stub in tests/helpers/app.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HAS_DB } from '../helpers/db.js';
import { createTestApp, idemKey, type TestApp } from '../helpers/app.js';
import { actors, inspectAndOffer, ok, submit, type Actors } from '../helpers/flow.js';

const PW = 'Trade1n-demo';

describe.skipIf(!HAS_DB)('customer sign-in with a password', () => {
  let t: TestApp; let a: Actors;
  const post = async (url: string, payload: Record<string, unknown>) => {
    const r = await t.app.inject({ method: 'POST', url, payload });
    return { status: r.statusCode, body: r.json() as Record<string, unknown> };
  };
  const codeFor = (phone: string) => t.auth.codes.get(phone) ?? '';
  const skipWait = (phone: string) => t.deps.pool.query(`update public.otp_send_log set created_at = created_at - interval '1 hour' where phone = $1`, [phone]);

  beforeAll(async () => {
    t = await createTestApp({ CUSTOMER_SIGN_IN: 'password' });
    a = await actors(t);
  });
  afterAll(async () => { await t?.close(); });

  it('registration: password and terms are required before a code is sent; one code creates the account and signs in', async () => {
    const phone = '+97455501234';
    const base = { phone, fullName: 'New Customer', accountType: 'CUSTOMER', email: 'new.customer@example.test' };
    expect((await post('/v1/auth/register', { ...base, acceptTerms: true })).body.message).toMatch(/password/i);
    expect((await post('/v1/auth/register', { ...base, password: PW })).body.message).toMatch(/terms and conditions/i);
    expect(t.auth.codes.has(phone)).toBe(false);

    const sent = await post('/v1/auth/register', { ...base, password: PW, acceptTerms: true, termsVersion: '2026-12-14' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    const done = await post('/v1/auth/register', { ...base, password: PW, acceptTerms: true, code: codeFor(phone) });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.token).toBeTruthy();
    const cust = (await t.deps.pool.query(`select id, email from public.customers where phone = $1`, [phone])).rows[0];
    expect(cust.email).toBe('new.customer@example.test');
    const terms = await t.deps.pool.query(`select details from public.audit_logs where action = 'TERMS_ACCEPTED' and object_id = $1`, [cust.id]);
    expect(terms.rows[0]?.details).toMatchObject({ version: '2026-12-14', at: 'registration' });

    // From now on: no code. Mobile number + password, or the saved email + password.
    const before = t.sms.outbox.length;
    const byPhone = await post('/v1/auth/customer/login', { identifier: '5550 1234', password: PW });
    expect(byPhone.status, JSON.stringify(byPhone.body)).toBe(200);
    expect(byPhone.body.portal).toBe('customer');
    const byEmail = await post('/v1/auth/customer/login', { identifier: 'New.Customer@example.test', password: PW });
    expect(byEmail.status).toBe(200);
    expect(t.sms.outbox.length).toBe(before);
    const me = await t.call('me.context', String(byEmail.body.token));
    expect(me.body.name).toBe('New Customer');

    expect((await post('/v1/auth/customer/login', { identifier: phone, password: 'wrong-pass1' })).body.message).toMatch(/not right/);
  });

  it('a customer without a password (registered before) sets one with a single code, then signs in with it', async () => {
    const phone = String((await t.deps.pool.query(`select phone from public.customers where id = 'CUS-00001'`)).rows[0].phone);
    expect((await post("/v1/auth/customer/login", { identifier: phone, password: PW })).status).toBeGreaterThanOrEqual(400);
    await skipWait(phone);
    const start = await post('/v1/auth/customer/reset/start', { phone });
    expect(start.status, JSON.stringify(start.body)).toBe(200);
    expect((await post('/v1/auth/customer/reset/finish', { phone, code: codeFor(phone), password: 'short' })).body.message).toMatch(/at least 8/);
    const fin = await post('/v1/auth/customer/reset/finish', { phone, code: codeFor(phone), password: PW });
    expect(fin.status, JSON.stringify(fin.body)).toBe(200);
    expect(fin.body.token).toBeTruthy();
    expect((await post('/v1/auth/customer/login', { identifier: phone, password: PW })).status).toBe(200);
  });

  it('a code alone no longer signs a customer in; staff numbers are sent to staff sign-in', async () => {
    const phone = String((await t.deps.pool.query(`select phone from public.customers where id = 'CUS-00001'`)).rows[0].phone);
    await skipWait(phone);
    expect((await post('/v1/auth/start', { phone })).status).toBe(200);
    const v = await post('/v1/auth/verify', { phone, code: codeFor(phone) });
    expect(v.status).toBeGreaterThanOrEqual(400);
    expect(v.body.usePassword).toBe(true);
    const staffPhone = String((await t.deps.pool.query(`select phone from public.app_users where id = 'USR-00003'`)).rows[0].phone);
    const s = await post('/v1/auth/customer/login', { identifier: staffPhone, password: PW });
    expect(s.body.useStaffSignIn).toBe(true);
  });

  it('wrong passwords pause sign-in for that number', async () => {
    const phone = '+97455501234';
    let last: Record<string, unknown> = {};
    for (let i = 0; i < 6; i++) last = (await post('/v1/auth/customer/login', { identifier: phone, password: `wrong-${i}x1` })).body;
    expect(String(last.message)).toMatch(/Too many sign-in attempts/);
  });

  it('accepting an offer with the terms ticked records the acceptance', async () => {
    const { tradeInId, imei } = await submit(t, a.customer);
    await inspectAndOffer(t, a.tech, tradeInId, imei);
    await ok(t.call('customer.acceptOffer', a.customer, { tradeInId, termsAccepted: true, termsVersion: '2026-12-14' }, idemKey()));
    const r = await t.deps.pool.query(`select details from public.audit_logs where action = 'TERMS_ACCEPTED' and object_id = $1`, [tradeInId]);
    expect(r.rows[0]?.details).toMatchObject({ version: '2026-12-14', at: 'offer acceptance' });
  });
});
