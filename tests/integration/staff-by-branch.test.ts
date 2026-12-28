/**
 * Staff by branch (owner decision 2026-12-28): no admin per branch; managers create staff and place them at a branch;
 * a technician placed at a branch sees that branch only.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HAS_DB } from '../helpers/db.js';
import { createTestApp, idemKey, type TestApp } from '../helpers/app.js';
import { actors, ok, submit, type Actors } from '../helpers/flow.js';

describe.skipIf(!HAS_DB)('staff by branch', () => {
  let t: TestApp; let a: Actors; let qm = ''; let tech = ''; let mall = ''; let souq = ''; let techId = '';
  const make = async (by: string, role: string, phone: string, extra: Record<string, unknown> = {}) =>
    t.call('admin.updateStaff', by, { mode: 'CREATE', phone, fullName: `Person ${phone}`, role, username: `p${phone}`, ...extra }, idemKey());
  beforeAll(async () => {
    t = await createTestApp(); a = await actors(t);
    qm = await t.tokenFor('USR-00002');
    mall = (await submit(t, a.customer, { branchId: 'BR-0001' })).tradeInId;
    souq = (await submit(t, a.customer, { branchId: 'BR-0002' })).tradeInId;
  });
  afterAll(async () => { await t?.close(); });

  it('nobody can create a branch admin any more, not even the owner', async () => {
    for (const by of [a.sa, qm]) expect((await make(by, 'KIOSK_ADMIN', '55001001', { branchId: 'BR-0001' })).status).toBe(403);
  });

  it('counter staff and technicians need an open branch when they are created', async () => {
    for (const role of ['KIOSK_AGENT', 'TECHNICIAN']) {
      expect((await make(qm, role, '55001002')).body.message).toMatch(/Choose the branch/);
      expect((await make(qm, role, '55001002', { branchId: 'BR-9999' })).body.message).toMatch(/does not exist/);
    }
    const r = await ok(make(qm, 'TECHNICIAN', '55001003', { branchId: 'BR-0001' }));
    techId = String(r.userId); tech = await t.tokenFor(techId);
    expect(((await ok(t.call('me.context', tech))).branch as { branchId: string }).branchId).toBe('BR-0001');
  });

  it('a technician at a branch sees and opens that branch only; one without a branch still sees all', async () => {
    const waiting = async (who: string) => ((await ok(t.call('tech.queues', who))).waiting as { tradeInId: string }[]).map((x) => x.tradeInId);
    expect(await waiting(tech)).toContain(mall); expect(await waiting(tech)).not.toContain(souq);
    const all = await waiting(await t.tokenFor('USR-00003'));
    expect(all).toContain(mall); expect(all).toContain(souq);
    expect((await t.call('tech.openInspection', tech, { tradeInId: souq })).status).toBe(404);
    expect((await t.call('docs.get', tech, { type: 'ORDER', id: souq })).status).toBe(404);
    const found = await ok(t.call('search.global', tech, { query: 'TI-' }));
    expect(JSON.stringify(found.groups)).toContain(mall); expect(JSON.stringify(found.groups)).not.toContain(souq);
    const notes = JSON.stringify(await ok(t.call('notify.list', tech)));
    expect(notes).not.toContain(souq);
    // The stored rule in the database says the same for a client that goes around the API.
    const sub = (await t.deps.pool.query('select auth_user_id from public.app_users where id = $1', [techId])).rows[0].auth_user_id;
    const c = await t.deps.pool.connect();
    try {
      await c.query('begin'); await c.query('set local role authenticated');
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: 'authenticated' })]);
      const ids = (await c.query('select id from public.trade_ins')).rows.map((r) => r.id);
      expect(ids).toContain(mall); expect(ids).not.toContain(souq);
    } finally { await c.query('rollback'); c.release(); }
    await ok(t.call('tech.openInspection', tech, { tradeInId: mall }));
  });

  it('a technician at a branch is still a technician: no IMEI search, no settlements or vouchers', async () => {
    const imei = String((await t.deps.pool.query('select imei from public.trade_ins where id = $1', [mall])).rows[0].imei);
    expect(JSON.stringify((await ok(t.call('search.global', tech, { query: imei }))).groups)).not.toContain(mall);
    expect((await t.call('docs.get', tech, { type: 'PAYOUT', id: mall })).status).toBe(403);
    expect((await t.call('admin.staff', tech, {})).status).toBe(403);
  });

  it('moving someone to another branch takes effect at once and signs them out', async () => {
    const sm = await t.tokenFor(String((await ok(make(a.sa, 'STOCK_MANAGER', '55001004'))).userId));
    const id = String((await ok(make(sm, 'KIOSK_AGENT', '55001005', { branchId: 'BR-0001' }))).userId);
    const old = await t.tokenFor(id);
    await new Promise((r) => setTimeout(r, 1100));
    await ok(t.call('admin.updateStaff', sm, { userId: id, role: 'KIOSK_AGENT', vendorId: 'VND-001', branchId: 'BR-0002' }, idemKey()));
    expect((await t.call('me.context', old)).status).toBe(401);
    // The stock manager manages counter staff only.
    expect((await t.call('admin.updateStaff', sm, { userId: techId, status: 'DISABLED' }, idemKey())).status).toBe(404);
    expect((await make(sm, 'TECHNICIAN', '55001006', { branchId: 'BR-0001' })).status).toBe(403);
    expect(((await ok(t.call('admin.staff', sm, {}))).staff as { role: string }[]).every((u) => u.role === 'KIOSK_AGENT')).toBe(true);
  });

  it('a Qatar Mobile admin never sets the password of an equal, the accountant or the owner', async () => {
    const other = String((await ok(make(a.sa, 'QM_ADMIN', '55001007'))).userId);
    const acc = String((await ok(make(a.sa, 'ACCOUNTANT', '55001008'))).userId);
    for (const userId of [other, acc, 'USR-00001']) {
      expect((await t.call('admin.setStaffPassword', qm, { userId, password: 'Some-Password-2026' })).status, userId).toBe(403);
    }
  });

  it('a technician at a partner with no branch sees that partner only', async () => {
    await t.deps.pool.query(`insert into public.vendors (id, name, code, default_commission_rate, status) values ('VND-090','Other Partner','OTH',0.05,'ACTIVE')`);
    await t.deps.pool.query(`insert into public.app_users (id, full_name, phone, role, vendor_id, status) values ('USR-09002','Partner Tech','+97455001012','TECHNICIAN','VND-001','ACTIVE'), ('USR-09003','Other Tech','+97455001013','TECHNICIAN','VND-090','ACTIVE')`);
    const all = async (id: string) => JSON.stringify(await ok(t.call('tech.queues', await t.tokenFor(id))));
    expect(await all('USR-09002')).toContain(souq); expect(await all('USR-09002')).toContain(mall);
    expect(await all('USR-09003')).not.toContain(souq); expect(await all('USR-09003')).not.toContain(mall);
    const other = await t.tokenFor('USR-09003');
    expect((await t.call('tech.openInspection', other, { tradeInId: souq })).status).toBe(404);
    expect(JSON.stringify(await ok(t.call('notify.list', other)))).not.toContain(souq);
  });

  it('a store manager whose branch closes is asked to choose again, not locked out', async () => {
    const m = await t.tokenFor(String((await ok(make(qm, 'STORE_MANAGER', '55001009'))).userId));
    await ok(t.call('kiosk.chooseBranch', m, { branchId: 'BR-0002' }));
    expect((await ok(t.call('kiosk.context', m))).branchId).toBe('BR-0002');
    await t.deps.pool.query(`update public.branches set active = false where id = 'BR-0002'`);
    const c = await ok(t.call('kiosk.context', m));
    expect(c.branchId).toBe('');
    expect((c.branches as { branchId: string }[]).map((b) => b.branchId)).toEqual(['BR-0001']);
    expect((await t.call('kiosk.chooseBranch', m, { branchId: 'BR-0002' })).body.message).toMatch(/not open/);
    await t.deps.pool.query(`update public.branches set active = true where id = 'BR-0002'`);
  });

  it('the migration turns existing branch admins into normal staff at the same branch, with an audit entry', async () => {
    await t.deps.pool.query(`insert into public.app_users (id, full_name, phone, username, role, vendor_id, branch_id, status) values ('USR-09001','Old Admin','+97455001010','old.admin','KIOSK_ADMIN','VND-001','BR-0001','ACTIVE')`);
    await t.deps.pool.query(readFileSync('supabase/migrations/20261228000200_staff_by_branch.sql', 'utf8'));
    expect((await t.deps.pool.query(`select role, branch_id, username, status from public.app_users where id = 'USR-09001'`)).rows[0])
      .toEqual({ role: 'KIOSK_AGENT', branch_id: 'BR-0001', username: 'old.admin', status: 'ACTIVE' });
    expect((await t.deps.pool.query(`select count(*)::int as n from public.audit_logs where object_id = 'USR-09001' and action = 'ROLE_CHANGED'`)).rows[0].n).toBe(1);
  });
});
