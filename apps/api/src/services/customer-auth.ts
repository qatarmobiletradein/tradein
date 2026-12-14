/**
 * Customer sign-in with a password (CUSTOMER_SIGN_IN=password, owner decision 2026-12-14).
 *
 *   auth.customerLogin        mobile number (or the optional email on the profile) + password
 *                             → Supabase session on the customer's own (phone) Auth user, then the
 *                             SAME profile checks as every request (principal.ts).
 *   auth.customerResetStart   "First time, or forgot your password?": an SMS code to the registered
 *                             number (auth.start's checks, limits and Send SMS hook).
 *   auth.customerResetFinish  code + new password → the number is verified, the password is set on
 *                             that Auth user, every other session ends, signed in.
 *
 * The SMS code is therefore sent only to verify a number (registration, first password, reset) —
 * never at an ordinary sign-in. Passwords are never stored or logged here; Supabase Auth keeps them.
 * Wrong passwords are limited per number (STAFF_LOGIN_MAX_FAILURES in 15 minutes, the same table
 * and rule as staff sign-in, keyed by a hash of the number).
 */
import type pg from 'pg';
import { withTransaction } from '../../../../packages/database/src/db.js';
import { ACTIONS } from '../../../../packages/domain/src/constants.js';
import { REFUSAL_MESSAGES, resolvePrincipal } from '../../../../packages/auth/src/principal.js';
import { AppError, fail } from '../../../../packages/shared/src/errors.js';
import { maskPhone, normalizeEmail, normalizePhone, sha256Hex, trim } from '../../../../packages/shared/src/text.js';
import type { Deps, RequestMeta } from '../context.js';
import { authOptions } from '../lib/auth-options.js';
import { writeAudit } from '../lib/audit.js';
import { authStart, sessionReply, verifyWithLimit } from './auth.js';
import { giveBack, markSucceeded, reserve } from './staff-auth.js';

const WRONG = 'The mobile number, email or password is not right. First time here? Choose “First time, or forgot your password?”.';
const PAUSED = 'Too many sign-in attempts for this account. Wait 15 minutes, or set a new password with “First time, or forgot your password?”.';
const UNAVAILABLE = 'Sign-in is temporarily unavailable. Please try again later.';
const NOT_ENABLED = 'Sign in with the code sent to your mobile number.';
const unavailable = () => new AppError('UNAVAILABLE', UNAVAILABLE);
const keyOf = (phone: string) => sha256Hex(`customer:${phone}`);

function requirePasswordMode(deps: Deps) {
  if (deps.config.CUSTOMER_SIGN_IN !== 'password') throw fail(NOT_ENABLED);
}

/** The customer password rule (Supabase Auth's own policy should be set no stricter than this). */
export function customerPasswordProblem(password: string, minLength: number): string | null {
  if (password.length < minLength || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return `Choose a password of at least ${minLength} characters, with letters and at least one number.`;
  }
  // Supabase Auth stores passwords with bcrypt, which reads at most 72 bytes.
  if (Buffer.byteLength(password, 'utf8') > 72) return 'Choose a password of at most 72 characters.';
  return null;
}

/** Who a sign-in name points at: a Qatar mobile number, or the email saved on a customer profile. */
async function phoneForIdentifier(pool: pg.Pool, identifier: string): Promise<{ phone: string; staff: boolean } | null> {
  const raw = trim(identifier);
  if (raw.includes('@')) {
    const email = normalizeEmail(raw);
    if (!email) return null;
    const c = (await pool.query<{ phone: string }>(
      `select phone from public.customers where email is not null and lower(btrim(email)) = $1 order by created_at limit 1`, [email])).rows[0];
    if (c) return { phone: c.phone, staff: false };
    const s = await pool.query('select 1 from public.app_users where email is not null and lower(btrim(email)) = $1', [email]);
    return s.rowCount ? { phone: '', staff: true } : null;
  }
  const phone = normalizePhone(raw);
  if (!phone) return null;
  if ((await pool.query('select 1 from public.app_users where phone = $1', [phone])).rowCount) return { phone, staff: true };
  return { phone, staff: false };
}

/* ------------------------------------------------------------------ login */

export async function customerLogin(deps: Deps, meta: RequestMeta, p: { identifier?: string; password?: string }) {
  requirePasswordMode(deps);
  const password = typeof p.password === 'string' ? p.password : '';
  if (!trim(p.identifier)) throw fail('Enter your mobile number or email.');
  if (!password || password.length > 256) throw fail(WRONG);
  const who = await phoneForIdentifier(deps.pool, p.identifier ?? '');
  if (who?.staff) throw fail(REFUSAL_MESSAGES.STAFF_METHOD!, { useStaffSignIn: true });
  if (!who) {
    if (trim(p.identifier).includes('@')) throw fail(WRONG);
    throw fail('Enter a valid Qatar mobile number, or the email saved on your account.');
  }
  const phone = who.phone;
  const cust = (await deps.pool.query<{ id: string; status: string }>('select id, status from public.customers where phone = $1', [phone])).rows[0];
  if (!cust) throw fail('We do not have an account for this number.', { needsRegistration: true });
  if (cust.status === 'DISABLED') throw fail('This account has been disabled.');

  const key = keyOf(phone);
  const max = deps.config.STAFF_LOGIN_MAX_FAILURES;
  let slot: number;
  try {
    slot = await reserve(deps.pool, key, 'LOGIN', (s) => (s.failures >= max ? new AppError('RATE_LIMITED', PAUSED) : null));
  } catch (e) {
    if (e instanceof AppError && e.code === 'RATE_LIMITED') {
      await writeAudit(deps.pool, null, meta, ACTIONS.CUSTOMER_LOGIN_PAUSED, 'PHONE', maskPhone(phone), {}).catch(() => undefined);
    }
    throw e;
  }

  const v = await deps.authGateway.passwordLoginPhone(phone, password, meta.ip);
  if (!v.ok) {
    if (v.status >= 500) { await giveBack(deps.pool, slot); throw unavailable(); }
    if (v.status === 429) { await giveBack(deps.pool, slot); throw new AppError('RATE_LIMITED', 'Too many sign-in attempts. Please try again later.'); }
    await writeAudit(deps.pool, null, meta, ACTIONS.CUSTOMER_LOGIN_FAILED, 'PHONE', maskPhone(phone), {}).catch(() => undefined);
    throw fail(WRONG);
  }
  await markSucceeded(deps.pool, slot);

  const claims = await deps.verifyToken(v.accessToken);
  if (!claims) {
    await deps.authGateway.logout(v.accessToken, 'local').catch(() => undefined);
    throw unavailable();
  }
  return withTransaction(deps.pool, async (tx) => {
    const r = await resolvePrincipal(tx, claims, authOptions(deps.config, { allowLink: true }));
    if (!r.ok || r.principal.principalType !== 'CUSTOMER') {
      await deps.authGateway.logout(v.accessToken, 'local').catch(() => undefined);
      throw fail(!r.ok ? (REFUSAL_MESSAGES[r.reason] ?? WRONG) : WRONG);
    }
    const pr = r.principal;
    await tx.query('update public.customers set last_login_at = now() where id = $1', [pr.principalId]);
    await writeAudit(tx, pr, meta, ACTIONS.LOGIN, 'CUSTOMER', pr.principalId, { details: { method: 'password', phone: maskPhone(phone) } });
    return sessionReply(pr, v);
  });
}

/* ------------------------------------------------- first password / reset */

export async function customerResetStart(deps: Deps, meta: RequestMeta, p: { phone?: string }) {
  requirePasswordMode(deps);
  const phone = normalizePhone(p.phone);
  if (!phone) throw fail('Enter a valid Qatar mobile number.');
  if ((await deps.pool.query('select 1 from public.app_users where phone = $1', [phone])).rowCount) {
    throw fail(REFUSAL_MESSAGES.STAFF_METHOD!, { useStaffSignIn: true });
  }
  // auth.start: unknown number → registration, disabled → refused, the per-number wait, then the code.
  return authStart(deps, meta, { phone });
}

export async function customerResetFinish(deps: Deps, meta: RequestMeta, p: { phone?: string; code?: string; password?: string }) {
  requirePasswordMode(deps);
  const phone = normalizePhone(p.phone);
  if (!phone) throw fail('Enter a valid Qatar mobile number.');
  const code = trim(p.code).replace(/\s/g, '');
  if (!/^\d{4,10}$/.test(code)) throw fail('Enter the code from the text message.');
  const password = typeof p.password === 'string' ? p.password : '';
  const problem = customerPasswordProblem(password, deps.config.CUSTOMER_PASSWORD_MIN_LENGTH);
  if (problem) throw fail(problem);
  if ((await deps.pool.query('select 1 from public.app_users where phone = $1', [phone])).rowCount) {
    throw fail(REFUSAL_MESSAGES.STAFF_METHOD!, { useStaffSignIn: true });
  }

  const v = await verifyWithLimit(deps, meta, phone, code, 'LOGIN');
  const claims = await deps.verifyToken(v.accessToken);
  if (!claims) throw unavailable();
  // The number is proved: link an imported profile, refuse disabled ones — the same checks as a sign-in.
  const pr = await withTransaction(deps.pool, async (tx) => {
    const r = await resolvePrincipal(tx, claims, authOptions(deps.config, { allowLink: true }));
    if (!r.ok || r.principal.principalType !== 'CUSTOMER') {
      await deps.authGateway.logout(v.accessToken, 'local').catch(() => undefined);
      throw fail(!r.ok ? (REFUSAL_MESSAGES[r.reason] ?? 'This account is not active.') : 'This account is not active.');
    }
    if (r.linked) await writeAudit(tx, r.principal, meta, ACTIONS.PROFILE_LINKED, 'CUSTOMER', r.principal.principalId, { details: { phone: maskPhone(phone) } });
    return r.principal;
  });

  const set = await deps.authGateway.setPassword(v.accessToken, password);
  if (!set.ok) {
    await deps.authGateway.logout(v.accessToken, 'local').catch(() => undefined);
    if (set.status === 422 && /same_password/i.test(set.code)) throw fail('Choose a password you have not used for this account before.');
    if (set.status === 422 && /weak_password/i.test(set.code)) throw fail(`That password is too weak or too common. ${customerPasswordProblem('', deps.config.CUSTOMER_PASSWORD_MIN_LENGTH)}`);
    throw unavailable();
  }
  // Every other session of this person ends (a lost phone, a shared computer); this one stays.
  await deps.authGateway.logout(v.accessToken, 'others').catch(() => undefined);
  await deps.pool.query('update public.customers set last_login_at = now() where id = $1', [pr.principalId]);
  await writeAudit(deps.pool, pr, meta, ACTIONS.CUSTOMER_PASSWORD_SET, 'CUSTOMER', pr.principalId, { details: { phone: maskPhone(phone) } }).catch(() => undefined);
  await writeAudit(deps.pool, pr, meta, ACTIONS.LOGIN, 'CUSTOMER', pr.principalId, { details: { method: 'code + new password', phone: maskPhone(phone) } }).catch(() => undefined);
  return sessionReply(pr, v);
}
