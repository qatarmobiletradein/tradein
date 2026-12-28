/**
 * Staff usernames (owner request 2026-12-16): technicians who share one mailbox each get their own sign-in, a
 * username and a password set by the administrator. Email sign-in keeps working for everyone who has one.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HAS_DB } from '../helpers/db.js';
import { createTestApp, idemKey, type TestApp } from '../helpers/app.js';
import { settleBackgroundWork } from '../../apps/api/src/services/staff-auth.js';

const GOOD = 'Staging-Demo-2026x';
const TECH_PW = 'Technician-2026a';

describe.skipIf(!HAS_DB)('staff sign-in with a username', () => {
  let t: TestApp;
  let admin = '';
  const post = async (url: string, payload: Record<string, unknown>) => {
    const r = await t.app.inject({ method: 'POST', url, payload });
    return { status: r.statusCode, body: r.json() as Record<string, unknown> };
  };
  const login = (email: string, password: string) => post('/v1/auth/staff/login', { email, password });

  beforeAll(async () => {
    t = await createTestApp({ STAFF_SIGN_IN: 'password' });
    await t.deps.pool.query(`update public.app_users set email = 'usr-00001@staff.example.test' where id = 'USR-00001'`);
    await post('/v1/auth/staff/reset/start', { email: 'usr-00001@staff.example.test' }); await settleBackgroundWork();
    const code = [...t.auth.mail].reverse().find((m) => m.to === 'usr-00001@staff.example.test')!.code;
    const r = await post('/v1/auth/staff/reset/finish', { email: 'usr-00001@staff.example.test', code, password: GOOD });
    admin = String(r.body.token);
  });
  afterAll(async () => { await t?.close(); });

  it('the owner adds a technician with a username and no email, sets the password; the technician signs in with the username', async () => {
    const base = { mode: 'CREATE', phone: '55000411', fullName: 'Rauf Technician', role: 'TECHNICIAN', branchId: 'BR-0001' };
    expect((await t.call('admin.updateStaff', admin, { ...base, username: 'R' }, idemKey())).body.message).toMatch(/3 to 32/);
    const created = await t.call('admin.updateStaff', admin, { ...base, username: 'Rauf' }, idemKey());
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    expect(String(created.body.message)).toMatch(/username rauf/);
    const id = String(created.body.userId);
    expect((await t.call('admin.updateStaff', admin, { mode: 'CREATE', phone: '55000412', fullName: 'Second Rauf', role: 'TECHNICIAN', branchId: 'BR-0001', username: 'rauf' }, idemKey())).body.message).toMatch(/already taken/);

    const set = await t.call('admin.setStaffPassword', admin, { userId: id, password: TECH_PW });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect(String(set.body.message)).toContain('rauf');

    const ok = await login('Rauf', TECH_PW);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const me = await t.call('me.context', String(ok.body.token));
    expect(me.status).toBe(200);
    expect(me.body.role).toBe('TECHNICIAN');
    expect(me.body.username).toBe('rauf');
    expect(me.body.email).toBe('');
    // Wrong password and unknown username: the usual answer.
    expect((await login('rauf', 'Wrong-Password-2026')).status).toBe(422);
    expect((await login('nobody', TECH_PW)).status).toBe(422);
    // The list shows the username.
    const list = await t.call('admin.staff', admin, {});
    expect((list.body.staff as { userId: string; username: string }[]).find((u) => u.userId === id)?.username).toBe('rauf');
    // No reset e-mail can go anywhere for a username-only person.
    const before = t.auth.mail.length;
    expect((await post('/v1/auth/staff/reset/start', { email: 'rauf' })).status).toBe(200);
    await settleBackgroundWork();
    expect(t.auth.mail.length).toBe(before);
  });

  it('a person with an email can also sign in with a username; email sign-in keeps working', async () => {
    await t.deps.pool.query(`update public.app_users set email = 'usr-00003@staff.example.test' where id = 'USR-00003'`);
    expect((await t.call('admin.updateStaff', admin, { userId: 'USR-00003', username: 'tech.three' }, idemKey())).status).toBe(200);
    expect((await t.call('admin.setStaffPassword', admin, { userId: 'USR-00003', password: TECH_PW })).status).toBe(200);
    expect((await login('tech.three', TECH_PW)).status).toBe(200);
    expect((await login('usr-00003@staff.example.test', TECH_PW)).status).toBe(200);
  });
});
