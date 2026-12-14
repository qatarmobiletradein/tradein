/**
 * Customers and SMS (owner decision 2026-12-14): no code is ever sent to a customer's phone. An account is
 * created with mobile number + password (email optional, terms required), sign-in is mobile number or
 * email + password, and "First time, or forgot your password?" e-mails a code to the address saved on the
 * account. Terms acceptance is recorded at registration and with the offer. Supabase Auth is the stub.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HAS_DB } from '../helpers/db.js';
import { createTestApp, idemKey, type TestApp } from '../helpers/app.js';
import { actors, inspectAndOffer, ok, submit, type Actors } from '../helpers/flow.js';

const PW = 'Trade1n-demo';

describe.skipIf(!HAS_DB)('customer accounts without SMS', () => {
  let t: TestApp; let a: Actors;
  const post = async (url: string, payload: Record<string, unknown>) => {
    const r = await t.app.inject({ method: 'POST', url, payload });
    return { status: r.statusCode, body: r.json() as Record<string, unknown> };
  };

  beforeAll(async () => {
    t = await createTestApp({ CUSTOMER_SIGN_IN: 'password' });
    a = await actors(t);
  });
  afterAll(async () => { await t?.close(); });

  it('Create account: no code at all; password and terms required; signed in at once', async () => {
    const phone = '+97455501234';
    const base = { phone, fullName: 'New Customer', accountType: 'CUSTOMER', email: 'new.customer@example.test' };
    const smsBefore = t.sms.outbox.length;
    expect((await post('/v1/auth/register', { ...base, acceptTerms: true })).body.message).toMatch(/password/i);
    expect((await post('/v1/auth/register', { ...base, password: PW })).body.message).toMatch(/terms and conditions/i);
    const done = await post('/v1/auth/register', { ...base, password: PW, acceptTerms: true, termsVersion: '2026-12-14' });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.token).toBeTruthy();
    expect(done.body.portal).toBe('customer');
    expect(t.sms.outbox.length).toBe(smsBefore);
    const cust = (await t.deps.pool.query(`select id, email, auth_user_id from public.customers where phone = $1`, [phone])).rows[0];
    expect(cust.email).toBe('new.customer@example.test');
    expect(cust.auth_user_id).toBeTruthy();
    const terms = await t.deps.pool.query(`select details from public.audit_logs where action = 'TERMS_ACCEPTED' and object_id = $1`, [cust.id]);
    expect(terms.rows[0]?.details).toMatchObject({ version: '2026-12-14', at: 'registration' });
    expect((await post('/v1/auth/register', { ...base, password: PW, acceptTerms: true })).body.needsLogin).toBe(true);
    expect((await post('/v1/auth/register', { phone: '+97455509999', fullName: 'Other Person', accountType: 'CUSTOMER', email: 'NEW.customer@example.test', password: PW, acceptTerms: true })).body.message).toMatch(/already used/);

    const byPhone = await post('/v1/auth/customer/login', { identifier: '5550 1234', password: PW });
    expect(byPhone.status, JSON.stringify(byPhone.body)).toBe(200);
    const byEmail = await post('/v1/auth/customer/login', { identifier: 'New.Customer@example.test', password: PW });
    expect(byEmail.status).toBe(200);
    expect((await t.call('me.context', String(byEmail.body.token))).body.name).toBe('New Customer');
    expect(t.sms.outbox.length).toBe(smsBefore);
  });

  it('no SMS code for a customer number; staff numbers are sent to staff sign-in', async () => {
    const phone = String((await t.deps.pool.query(`select phone from public.customers where id = 'CUS-00001'`)).rows[0].phone);
    const before = t.sms.outbox.length;
    const s = await post('/v1/auth/start', { phone });
    expect(s.status).toBeGreaterThanOrEqual(400);
    expect(s.body.usePassword).toBe(true);
    expect(t.sms.outbox.length).toBe(before);
    const staffPhone = String((await t.deps.pool.query(`select phone from public.app_users where id = 'USR-00003'`)).rows[0].phone);
    expect((await post('/v1/auth/customer/login', { identifier: staffPhone, password: PW })).body.useStaffSignIn).toBe(true);
  });

  it('a customer without a password (or who forgot it) gets one from a Qatar Mobile administrator — no code', async () => {
    const phone = String((await t.deps.pool.query(`select phone from public.customers where id = 'CUS-00001'`)).rows[0].phone);
    await t.tokenFor('CUS-00001'); // an OTP-era Auth user (phone only), as existing customers have
    const oldSession = await t.tokenFor('CUS-00001');
    await new Promise((r) => setTimeout(r, 1100));
    expect((await post('/v1/auth/customer/login', { identifier: phone, password: PW })).status).toBeGreaterThanOrEqual(400);
    expect((await t.call('admin.setCustomerPassword', a.sa, { customerId: 'CUS-00001', password: 'short' })).body.message).toMatch(/at least 8/);
    expect((await t.call('admin.setCustomerPassword', a.staffSouq, { customerId: 'CUS-00001', password: PW })).status).toBeGreaterThanOrEqual(400);
    const set = await t.call('admin.setCustomerPassword', a.sa, { customerId: 'CUS-00001', password: PW });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    await new Promise((r) => setTimeout(r, 1100));
    expect((await post('/v1/auth/customer/login', { identifier: phone, password: PW })).status).toBe(200);
    expect((await t.call('me.context', oldSession)).status).toBe(401); // earlier sessions end
    // An imported customer with no Auth user at all gets one.
    await t.deps.pool.query(`insert into public.customers (id, full_name, phone, status) values ('CUS-09999', 'Imported Person', '+97455507070', 'ACTIVE') on conflict do nothing`);
    expect((await t.call('admin.setCustomerPassword', a.sa, { customerId: 'CUS-09999', password: PW })).status).toBe(200);
    await new Promise((r) => setTimeout(r, 1100));
    expect((await post('/v1/auth/customer/login', { identifier: '55507070', password: PW })).status).toBe(200);
  });

  it('wrong passwords pause sign-in for that number', async () => {
    let last: Record<string, unknown> = {};
    for (let i = 0; i < 6; i++) last = (await post('/v1/auth/customer/login', { identifier: '+97455501234', password: `wrong-${i}x1` })).body;
    expect(String(last.message)).toMatch(/Too many sign-in attempts/);
  });

  it('accepting an offer with the terms ticked records the acceptance', async () => {
    const customer = await t.tokenFor('CUS-00001'); // a fresh session (the password reset above ended the earlier ones)
    const { tradeInId, imei } = await submit(t, customer);
    await inspectAndOffer(t, a.tech, tradeInId, imei);
    await ok(t.call('customer.acceptOffer', customer, { tradeInId, termsAccepted: true, termsVersion: '2026-12-14' }, idemKey()));
    const r = await t.deps.pool.query(`select details from public.audit_logs where action = 'TERMS_ACCEPTED' and object_id = $1`, [tradeInId]);
    expect(r.rows[0]?.details).toMatchObject({ version: '2026-12-14', at: 'offer acceptance' });
  });
});
