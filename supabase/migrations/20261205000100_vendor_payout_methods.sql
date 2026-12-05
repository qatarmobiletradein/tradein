-- =====================================================================
-- 20261205000100_vendor_payout_methods.sql
--
-- Approved business update 2026-12-05: vendor-specific payout methods,
-- customer acknowledgment of the payout, voucher QR redemption, cash
-- payment, reported payout issues and user deletion.
--
--   Qatar Mobile   QM_VOUCHER (internal digital voucher, QR-redeemable), CASH
--   Carrefour      CARREFOUR_CLUB_CREDIT, EXTERNAL_VOUCHER (both issued offline by
--                  Carrefour staff and confirmed manually in the system; no API yet)
--   any other      PARTNER_VOUCHER (the existing behaviour: the partner issues a voucher)
--
-- The payout record stays public.vouchers (one live row per trade-in, money frozen,
-- referenced by the finance gates); it gains the method, the customer's registered
-- mobile, the optional external reference/remarks, how the issuance was verified,
-- and, for Qatar Mobile vouchers, an expiry, a QR token and the redemption.
--
--   payout issued      DEVICE_RECEIVED/AWAITING_VOUCHER -> VOUCHER_ISSUED -> READY_FOR_COLLECTION (unchanged)
--                      customer_ack_status = PENDING
--   customer confirms  customer_ack_status = CONFIRMED  (customer and technician side complete)
--   customer reports   customer_ack_status = NOT_RECEIVED, an OPEN payout issue; the transaction stays open
--   finance            only CONFIRMED (or pre-existing NOT_REQUIRED) trade-ins can be paid to a partner
--   internal vendor    settlement_mode = INTERNAL (Qatar Mobile): no intercompany payment; a confirmed
--                      trade-in closes directly READY_FOR_COLLECTION -> CLOSED
--
-- Additive and forward-only. Existing rows keep their meaning: earlier payouts are
-- PARTNER_VOUCHER with customer_ack_status NOT_REQUIRED, so they stay payable exactly as before.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Per-vendor payout configuration (Super Admin, audited by the API)
-- ---------------------------------------------------------------------
alter table public.vendors
  add column if not exists settlement_mode text not null default 'VENDOR_PAYMENT';
alter table public.vendors drop constraint if exists vendors_settlement_mode_check;
alter table public.vendors add constraint vendors_settlement_mode_check check (settlement_mode in ('VENDOR_PAYMENT','INTERNAL'));

create table if not exists public.vendor_payout_methods (
  vendor_id      text not null references public.vendors(id),
  method         text not null check (method in ('QM_VOUCHER','CASH','CARREFOUR_CLUB_CREDIT','EXTERNAL_VOUCHER','PARTNER_VOUCHER')),
  enabled        boolean not null default true,
  display_order  integer not null default 10,
  validity_days  integer check (validity_days is null or validity_days between 1 and 3650),
  updated_by     text,
  updated_at     timestamptz not null default now(),
  primary key (vendor_id, method)
);
alter table public.vendor_payout_methods enable row level security;
revoke all on public.vendor_payout_methods from anon, authenticated;

-- Seed by partner code, so the ids of the live partners do not need to be known here.
insert into public.vendor_payout_methods (vendor_id, method, enabled, display_order, validity_days, updated_by)
select v.id, x.method, true, x.ord, x.validity, 'migration 20261205000100'
  from public.vendors v
  join (values ('QM','QM_VOUCHER',1,365), ('QM','CASH',2,null),
               ('CAR','CARREFOUR_CLUB_CREDIT',1,null), ('CAR','EXTERNAL_VOUCHER',2,null)) as x(code, method, ord, validity)
    on upper(v.code) = x.code
on conflict (vendor_id, method) do nothing;
-- Qatar Mobile does not pay itself: its trade-ins follow the internal accounting rules.
update public.vendors set settlement_mode = 'INTERNAL' where upper(code) = 'QM' and settlement_mode = 'VENDOR_PAYMENT';

-- ---------------------------------------------------------------------
-- 2. Trade-in: the selected method and the customer's acknowledgment
-- ---------------------------------------------------------------------
alter table public.trade_ins
  add column if not exists payout_method        text,
  add column if not exists payout_selected_at   timestamptz,
  add column if not exists payout_issued_at     timestamptz,
  add column if not exists customer_ack_status  text not null default 'NOT_REQUIRED',
  add column if not exists customer_ack_at      timestamptz,
  add column if not exists verify_token         text;
alter table public.trade_ins drop constraint if exists trade_ins_payout_method_check;
alter table public.trade_ins add constraint trade_ins_payout_method_check
  check (payout_method is null or payout_method in ('QM_VOUCHER','CASH','CARREFOUR_CLUB_CREDIT','EXTERNAL_VOUCHER','PARTNER_VOUCHER'));
alter table public.trade_ins drop constraint if exists trade_ins_customer_ack_check;
alter table public.trade_ins add constraint trade_ins_customer_ack_check
  check (customer_ack_status in ('NOT_REQUIRED','PENDING','CONFIRMED','NOT_RECEIVED'));
alter table public.trade_ins drop constraint if exists trade_ins_customer_ack_confirmed;
alter table public.trade_ins add constraint trade_ins_customer_ack_confirmed
  check (customer_ack_status <> 'CONFIRMED' or customer_ack_at is not null);
create unique index if not exists trade_ins_verify_token_key on public.trade_ins (verify_token) where verify_token is not null;
create index if not exists trade_ins_ack_idx on public.trade_ins (customer_ack_status) where customer_ack_status in ('PENDING','NOT_RECEIVED');

-- A Qatar Mobile (INTERNAL) trade-in closes once the customer confirmed receipt.
insert into public.trade_in_transitions (from_status, to_status) values ('READY_FOR_COLLECTION','CLOSED')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 3. Payout record (public.vouchers): method, evidence, QR, redemption
-- ---------------------------------------------------------------------
alter table public.vouchers
  add column if not exists payout_method          text not null default 'PARTNER_VOUCHER',
  add column if not exists issuance_verification  text not null default 'MANUAL_VENDOR_CONFIRMATION',
  add column if not exists customer_mobile        text,
  add column if not exists external_reference     text,
  add column if not exists remarks                text,
  add column if not exists issued_by_name         text,
  add column if not exists expires_at             timestamptz,
  add column if not exists qr_token               text,
  add column if not exists redemption_status      text not null default 'NOT_APPLICABLE',
  add column if not exists redeemed_at            timestamptz,
  add column if not exists redeemed_by            text,
  add column if not exists redeemed_branch_id     text,
  add column if not exists redemption_reference   text;
alter table public.vouchers drop constraint if exists vouchers_payout_method_check;
alter table public.vouchers add constraint vouchers_payout_method_check
  check (payout_method in ('QM_VOUCHER','CASH','CARREFOUR_CLUB_CREDIT','EXTERNAL_VOUCHER','PARTNER_VOUCHER'));
-- SYSTEM_ISSUED: generated by this system (Qatar Mobile voucher); MANUAL_VENDOR_CONFIRMATION: a vendor
-- employee says they issued it outside the system; CASH_HANDOVER: a cash handover recorded by staff;
-- EXTERNAL_API_VERIFIED: reserved for a future direct integration (no such integration exists today).
alter table public.vouchers drop constraint if exists vouchers_issuance_verification_check;
alter table public.vouchers add constraint vouchers_issuance_verification_check
  check (issuance_verification in ('SYSTEM_ISSUED','MANUAL_VENDOR_CONFIRMATION','CASH_HANDOVER','EXTERNAL_API_VERIFIED'));
alter table public.vouchers drop constraint if exists vouchers_redemption_status_check;
alter table public.vouchers add constraint vouchers_redemption_status_check
  check (redemption_status in ('NOT_APPLICABLE','UNREDEEMED','REDEEMED'));
alter table public.vouchers drop constraint if exists vouchers_redemption_only_qm;
alter table public.vouchers add constraint vouchers_redemption_only_qm
  check (redemption_status = 'NOT_APPLICABLE' or (payout_method = 'QM_VOUCHER' and qr_token is not null));
alter table public.vouchers drop constraint if exists vouchers_redeemed_fields;
alter table public.vouchers add constraint vouchers_redeemed_fields
  check (redemption_status <> 'REDEEMED' or (redeemed_at is not null and redeemed_by is not null and redeemed_branch_id is not null));
create unique index if not exists vouchers_qr_token_key on public.vouchers (qr_token) where qr_token is not null;
create index if not exists vouchers_method_idx on public.vouchers (payout_method, issued_at desc);

-- Existing rows predate the methods: a partner-issued voucher (the default above) recorded by the partner.

-- The printed document stays the same document: number, money, method, QR and mobile never change, and a
-- redemption is final. (Replaces the 20261008000200 function; same trigger.)
create or replace function app.enforce_voucher_rules() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if old.status = 'VOIDED' and new.status <> 'VOIDED' then
    raise exception 'voucher % is voided', old.id using errcode = 'P0001', hint = 'QM_VOUCHER_VOIDED';
  end if;
  if new.customer_value is distinct from old.customer_value or
     new.commission_value is distinct from old.commission_value or
     new.total_settlement is distinct from old.total_settlement or
     new.voucher_number is distinct from old.voucher_number or
     new.trade_in_id is distinct from old.trade_in_id or
     new.payout_method is distinct from old.payout_method or
     new.customer_mobile is distinct from old.customer_mobile or
     new.issued_at is distinct from old.issued_at or
     (old.qr_token is not null and new.qr_token is distinct from old.qr_token) or
     (old.expires_at is not null and new.expires_at is distinct from old.expires_at) then
    raise exception 'voucher % is a printed document; its figures cannot change', old.id
      using errcode = 'P0001', hint = 'QM_VOUCHER_IMMUTABLE';
  end if;
  if old.redemption_status = 'REDEEMED' and (new.redemption_status <> 'REDEEMED'
       or new.redeemed_at is distinct from old.redeemed_at or new.redeemed_by is distinct from old.redeemed_by) then
    raise exception 'voucher % has been redeemed; the redemption is final', old.id
      using errcode = 'P0001', hint = 'QM_VOUCHER_REDEEMED';
  end if;
  if new.redemption_status = 'REDEEMED' and old.redemption_status <> 'REDEEMED' then
    if old.status <> 'ISSUED' or new.status <> 'ISSUED' then
      raise exception 'voucher % is not active and cannot be redeemed', old.id using errcode = 'P0001', hint = 'QM_VOUCHER_NOT_ACTIVE';
    end if;
    if old.expires_at is not null and old.expires_at < now() then
      raise exception 'voucher % has expired', old.id using errcode = 'P0001', hint = 'QM_VOUCHER_EXPIRED';
    end if;
  end if;
  if old.status = 'ISSUED' and new.status = 'VOIDED' and old.redemption_status = 'REDEEMED' then
    raise exception 'voucher % has been redeemed and cannot be voided', old.id using errcode = 'P0001', hint = 'QM_VOUCHER_REDEEMED';
  end if;
  return new;
end $$;

-- The QR token is a bearer secret: never readable through PostgREST (column grants are explicit,
-- so the new columns are not granted to authenticated; this keeps it that way if they ever are).
revoke select (qr_token) on public.vouchers from anon, authenticated;
revoke select (verify_token) on public.trade_ins from anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Customer acknowledgments (append-only evidence)
-- ---------------------------------------------------------------------
create table if not exists public.payout_acknowledgments (
  id                  uuid primary key default gen_random_uuid(),
  trade_in_id         text not null references public.trade_ins(id),
  voucher_id          text not null references public.vouchers(id),
  customer_id         text not null references public.customers(id),
  response            text not null check (response in ('CONFIRMED','NOT_RECEIVED')),
  amount              numeric(12,2) not null check (amount >= 0),
  currency            char(3) not null default 'QAR',
  acknowledgment_text text not null,
  notification_id     text,
  issue_id            text,
  request_id          text,
  created_at          timestamptz not null default now()
);
create unique index if not exists payout_ack_one_confirmation on public.payout_acknowledgments (trade_in_id) where response = 'CONFIRMED';
create index if not exists payout_ack_tradein_idx on public.payout_acknowledgments (trade_in_id, created_at);
alter table public.payout_acknowledgments enable row level security;
revoke all on public.payout_acknowledgments from anon, authenticated;

create or replace function app.protect_payout_acknowledgments() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception 'customer acknowledgments are append-only' using errcode = 'P0001', hint = 'QM_ACK_APPEND_ONLY';
end $$;
drop trigger if exists payout_acknowledgments_append_only on public.payout_acknowledgments;
create trigger payout_acknowledgments_append_only before update or delete on public.payout_acknowledgments
  for each row execute function app.protect_payout_acknowledgments();

-- ---------------------------------------------------------------------
-- 5. Reported payout issues ("Not received")
-- ---------------------------------------------------------------------
create table if not exists public.payout_issues (
  id               text primary key check (id ~ '^PIS-[0-9]{5,}$'),
  trade_in_id      text not null references public.trade_ins(id),
  voucher_id       text references public.vouchers(id),
  vendor_id        text not null references public.vendors(id),
  branch_id        text not null,
  customer_id      text not null references public.customers(id),
  status           text not null default 'OPEN' check (status in ('OPEN','RESOLVED')),
  reported_text    text,
  reported_at      timestamptz not null default now(),
  resolution       text check (resolution is null or resolution in ('PAYOUT_CONFIRMED','PAYOUT_CORRECTED','OTHER')),
  resolution_note  text,
  resolved_by      text,
  resolved_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  foreign key (branch_id, vendor_id) references public.branches (id, vendor_id),
  check (status <> 'RESOLVED' or (resolved_by is not null and resolved_at is not null and resolution is not null))
);
create unique index if not exists payout_issues_one_open on public.payout_issues (trade_in_id) where status = 'OPEN';
create index if not exists payout_issues_vendor_idx on public.payout_issues (vendor_id, status, reported_at desc);
alter table public.payout_issues enable row level security;
revoke all on public.payout_issues from anon, authenticated;

-- ---------------------------------------------------------------------
-- 6. Actionable notifications (reuse public.notifications)
-- ---------------------------------------------------------------------
alter table public.notifications
  add column if not exists action_type       text,
  add column if not exists action_state      text,
  add column if not exists action_payload    jsonb,
  add column if not exists action_updated_at timestamptz;
alter table public.notifications drop constraint if exists notifications_action_check;
alter table public.notifications add constraint notifications_action_check
  check ((action_type is null and action_state is null)
         or (action_type = 'PAYOUT_ACK' and action_state in ('PENDING','CONFIRMED','NOT_RECEIVED','SUPERSEDED')));
create index if not exists notifications_action_idx on public.notifications (entity_id) where action_type is not null;

-- ---------------------------------------------------------------------
-- 7. Finance: only acknowledged payouts can be paid to a partner
-- ---------------------------------------------------------------------
create or replace function app.enforce_settlement_claim() returns trigger
language plpgsql set search_path = public, pg_temp as $$
declare
  s_status text;
  s_kind   text;
  v_mode   text;
begin
  if old.settlement_id is not null and new.settlement_id is distinct from old.settlement_id then
    select status, kind into s_status, s_kind from public.settlements where id = old.settlement_id;
    if s_kind = 'VENDOR_PAYMENT' or s_status in ('SUBMITTED','APPROVED','PAID','CLOSED') then
      raise exception 'trade-in % belongs to % settlement %', old.id, s_status, old.settlement_id
        using errcode = 'P0001', hint = 'QM_SETTLEMENT_LOCKED';
    end if;
  end if;
  if new.settlement_id is not null and old.settlement_id is distinct from new.settlement_id then
    select kind into s_kind from public.settlements where id = new.settlement_id;
    if s_kind = 'VENDOR_PAYMENT' then
      if old.status <> 'READY_FOR_COLLECTION' or new.status <> 'PAYMENT_SENT'
         or new.voucher_id is null or new.owner_approved_at is null then
        raise exception 'trade-in % cannot be paid: it needs the owner''s approval and a live voucher (it is %)', new.id, old.status
          using errcode = 'P0001', hint = 'QM_NOT_PAYABLE';
      end if;
      if new.customer_ack_status not in ('CONFIRMED','NOT_REQUIRED') then
        raise exception 'trade-in % cannot be paid: the customer has not confirmed receipt', new.id
          using errcode = 'P0001', hint = 'QM_CUSTOMER_ACK_REQUIRED';
      end if;
      select settlement_mode into v_mode from public.vendors where id = new.vendor_id;
      if v_mode = 'INTERNAL' then
        raise exception 'trade-in % belongs to an internal vendor; there is no partner payment', new.id
          using errcode = 'P0001', hint = 'QM_INTERNAL_VENDOR';
      end if;
    elsif new.status <> 'COLLECTED' or new.owner_approved_at is not null then
      raise exception 'only COLLECTED trade-ins outside the approval workflow can be batch-settled (% is %)', new.id, new.status
        using errcode = 'P0001', hint = 'QM_NOT_SETTLEABLE';
    end if;
  end if;
  return new;
end $$;

-- The state machine: the 20261010000200 rules plus the internal-vendor closure gate.
create or replace function app.enforce_trade_in_transition() returns trigger
language plpgsql set search_path = public, pg_temp as $$
declare
  v_mode text;
begin
  if new.status is distinct from old.status then
    if not exists (select 1 from public.trade_in_transitions
                    where from_status = old.status and to_status = new.status) then
      raise exception 'invalid trade-in transition % -> %', old.status, new.status
        using errcode = 'P0001', hint = 'QM_INVALID_TRANSITION';
    end if;
    if new.status in ('INSPECTION_IN_PROGRESS','INSPECTION_COMPLETED','AWAITING_OWNER_APPROVAL') then
      new.owner_approved_at := null;
      new.owner_approved_by := null;
    end if;
    if new.status = 'FINAL_OFFER_READY' and new.owner_approved_at is null then
      raise exception 'trade-in % has not been approved by the owner', old.id
        using errcode = 'P0001', hint = 'QM_OWNER_APPROVAL_REQUIRED';
    end if;
    if new.status in ('COLLECTED','SETTLED') and new.owner_approved_at is not null then
      raise exception 'trade-in % is paid through the accountant, not a settlement batch', old.id
        using errcode = 'P0001', hint = 'QM_WRONG_PAYMENT_PATH';
    end if;
    -- An internal vendor (Qatar Mobile) closes straight after the customer's confirmation.
    if old.status = 'READY_FOR_COLLECTION' and new.status = 'CLOSED' then
      select settlement_mode into v_mode from public.vendors where id = new.vendor_id;
      if v_mode is distinct from 'INTERNAL' or new.customer_ack_status <> 'CONFIRMED' or new.voucher_id is null then
        raise exception 'trade-in % can close only for an internal vendor after the customer confirmed receipt', old.id
          using errcode = 'P0001', hint = 'QM_NOT_CLOSABLE';
      end if;
      new.closed_at := coalesce(new.closed_at, now());
    end if;
    if new.status = 'CLOSED' and old.status = 'VENDOR_CONFIRMED' then
      new.closed_at := coalesce(new.closed_at, now());
    end if;
  end if;
  if old.voucher_id is not null and new.voucher_id is not distinct from old.voucher_id and (
       new.final_customer_value is distinct from old.final_customer_value or
       new.commission_value     is distinct from old.commission_value or
       new.total_settlement     is distinct from old.total_settlement) then
    raise exception 'trade-in % has a live voucher; its value cannot change', old.id
      using errcode = 'P0001', hint = 'QM_VALUE_FROZEN';
  end if;
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 8. Runtime role grants (the API role created by 20261008001100)
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'qm_api') then
    grant select, insert, update on public.vendor_payout_methods to qm_api;
    grant select, insert on public.payout_acknowledgments to qm_api;
    grant select, insert, update on public.payout_issues to qm_api;
    grant execute on function app.protect_payout_acknowledgments() to qm_api;
  end if;
end $$;
revoke all on function app.protect_payout_acknowledgments() from public;
