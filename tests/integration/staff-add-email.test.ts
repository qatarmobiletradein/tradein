/**
 * A staff member with no work email registers it from the portal (owner decision 2026-12-14), then sets a
 * password with the e-mailed reset code and signs in with email + password.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HAS_DB } from '../helpers/db.js';
import { createTestApp, type TestApp } from '../helpers/app.js';
import { settleBackgroundWork } from '../../apps/api/src/services/staff-auth.js';

describe.skipIf(!HAS_DB)('staff add their own work email', () => {
  let t: TestApp;
  const post = async (url: string, payload: Record<string, unknown>) => {
    const r = await t.app.inject({ method: 'POST', url, payload });
    return { status: r.statusCode, body: r.json() as Record<string, unknown> };
  };
  beforeAll(async () => {
    t = await createTestApp({ STAFF_SIGN_IN: 'both' });
    await t.deps.pool.query(`update public.app_users set email = null where id = 'USR-00003'`);
    await t.deps.pool.query(`update public.app_users set email = 'taken@staff.example.test' where id = 'USR-00004'`);
  });
  afterAll(async () => { await t?.close(); });

  it('adds it once, refuses a taken or second address, and the reset code then reaches it', async () => {
    const tech = await t.tokenFor('USR-00003');
    expect((await t.call('me.context', tech)).body.email).toBe('');
    expect((await t.call('staff.addOwnEmail', tech, { email: 'Taken@staff.example.test' })).body.message).toMatch(/already used/);
    const ok = await t.call('staff.addOwnEmail', tech, { email: 'Tech.One@staff.example.test' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await t.call('me.context', tech)).body.email).toBe('tech.one@staff.example.test');
    expect((await t.call('staff.addOwnEmail', tech, { email: 'other@staff.example.test' })).body.message).toMatch(/already has a work email/);
    expect((await t.call('staff.addOwnEmail', await t.tokenFor('CUS-00001'), { email: 'x@example.test' })).status).toBeGreaterThanOrEqual(400);

    expect((await post('/v1/auth/staff/reset/start', { email: 'tech.one@staff.example.test' })).status).toBe(200);
    await settleBackgroundWork();
    const code = [...t.auth.mail].reverse().find((m) => m.to === 'tech.one@staff.example.test')?.code;
    expect(code).toMatch(/^\d{6}$/);
    const fin = await post('/v1/auth/staff/reset/finish', { email: 'tech.one@staff.example.test', code, password: 'Technician-2026x' });
    expect(fin.status, JSON.stringify(fin.body)).toBe(200);
    expect((await post('/v1/auth/staff/login', { email: 'tech.one@staff.example.test', password: 'Technician-2026x' })).status).toBe(200);
  });
});
