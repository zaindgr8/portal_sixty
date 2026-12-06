-- Workspace billing: one USD wallet per workspace, topped up through Ziina.
-- Run once in Supabase → SQL Editor → New query → Run. Safe to re-run.
--
-- The wallet is the reseller ledger: a client pays DevMate through Ziina (USD)
-- and the balance draws down against real Retell call spend. Retell has no
-- balance API, so the wallet never shows a live Retell balance — only what was
-- spent. Twilio's live balance is read through its API at request time
-- (see src/lib/billing/twilio.ts). All amounts are integer USD cents.

create table if not exists public.wallet_balances (
  workspace_id text primary key references public.workspaces (id) on delete cascade,
  balance_cents bigint not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.wallet_transactions (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.workspaces (id) on delete cascade,
  kind text not null check (kind in ('topup', 'drawdown', 'refund', 'adjustment')),
  amount_cents bigint not null, -- signed USD cents: +credit, -debit
  status text not null default 'completed' check (status in ('pending', 'completed', 'failed')),
  reference text not null, -- dedup key: 'ziina:<payment intent id>' or 'retell:<call id>'
  ziina_payment_intent_id text,
  retell_call_id text,
  note text,
  created_by text,
  created_at timestamptz not null default now(),
  unique (workspace_id, reference)
);
create index if not exists wallet_transactions_ws_idx on public.wallet_transactions (workspace_id, created_at desc);
create index if not exists wallet_transactions_intent_idx on public.wallet_transactions (ziina_payment_intent_id) where ziina_payment_intent_id is not null;

-- One row per Ziina payment intent, so the webhook can tell which workspace paid
-- (Ziina's webhook payload carries no workspace of its own).
create table if not exists public.ziina_payment_intents (
  id text primary key, -- Ziina payment intent id
  workspace_id text not null references public.workspaces (id) on delete cascade,
  amount_cents bigint not null, -- USD cents the client was asked to pay
  currency text not null default 'USD',
  status text not null default 'pending' check (status in ('pending', 'completed', 'failed', 'canceled')),
  created_by text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists ziina_payment_intents_ws_idx on public.ziina_payment_intents (workspace_id, created_at desc);

-- Only the server (secret key) may touch these tables.
alter table public.wallet_balances enable row level security;
alter table public.wallet_transactions enable row level security;
alter table public.ziina_payment_intents enable row level security;

-- Post one ledger entry and move the balance, atomically. Idempotent on
-- (workspace_id, reference): a second call with the same reference (Ziina
-- retries its webhook up to 3 times; the daily reconcile re-reads the same
-- calls) returns applied = false and changes nothing.
create or replace function public.wallet_post_transaction(
  p_workspace_id text,
  p_kind text,
  p_amount_cents bigint,
  p_reference text,
  p_ziina_payment_intent_id text default null,
  p_retell_call_id text default null,
  p_note text default null,
  p_created_by text default null
)
returns table (applied boolean, new_balance_cents bigint)
language plpgsql set search_path = public as $$
declare
  did_insert boolean;
  bal bigint;
begin
  insert into public.wallet_transactions (workspace_id, kind, amount_cents, reference, ziina_payment_intent_id, retell_call_id, note, created_by)
  values (p_workspace_id, p_kind, p_amount_cents, p_reference, p_ziina_payment_intent_id, p_retell_call_id, p_note, p_created_by)
  on conflict (workspace_id, reference) do nothing
  returning true into did_insert;
  did_insert := coalesce(did_insert, false);

  if did_insert then
    insert into public.wallet_balances (workspace_id, balance_cents, updated_at)
    values (p_workspace_id, p_amount_cents, now())
    on conflict (workspace_id) do update set
      balance_cents = public.wallet_balances.balance_cents + excluded.balance_cents,
      updated_at = now();
  end if;

  select w.balance_cents into bal from public.wallet_balances w where w.workspace_id = p_workspace_id;
  return query select did_insert, coalesce(bal, 0);
end;
$$;
revoke execute on function public.wallet_post_transaction(text, text, bigint, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.wallet_post_transaction(text, text, bigint, text, text, text, text, text) to service_role;
