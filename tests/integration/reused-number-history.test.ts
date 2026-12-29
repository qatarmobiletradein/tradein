/** Numbers restarted from 1 on 2026-12-29: a new trade-in never shows the history of a cleared test order with its number. */
import { afterAll, beforeAll, expect, it, describe } from 'vitest';
import { HAS_DB } from '../helpers/db.js';
import { createTestApp, type TestApp } from '../helpers/app.js';
import { actors, ok, submit, type Actors } from '../helpers/flow.js';

describe.skipIf(!HAS_DB)('history of a reused number', () => {
  let t: TestApp; let a: Actors;
  beforeAll(async () => { t = await createTestApp(); a = await actors(t); });
  afterAll(async () => { await t?.close(); });
  it('shows its own events only', async () => {
    const id = (await submit(t, a.customer, { branchId: 'BR-0001' })).tradeInId;
    const action = String((await t.deps.pool.query('select action from public.audit_logs where object_id = $1 limit 1', [id])).rows[0].action);
    await t.deps.pool.query(`insert into public.audit_logs (occurred_at, actor_name, action, object_type, object_id) values (now() - interval '40 days', 'Old Test Person', $2, 'TRADEIN', $1)`, [id, action]);
    const r = JSON.stringify(await ok(t.call('admin.tradeIn', a.sa, { tradeInId: id })));
    expect(r).not.toContain('Old Test Person');
    expect(r).toContain(action);
  });
});
