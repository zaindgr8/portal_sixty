import "server-only";
import { q, sb } from "../supabase";
import { inWorkspace } from "../tenant/context";
import { listWorkspaces, type Workspace } from "../tenant/workspaces";
import { baseFilter, cached, listCalls } from "../voice/server/retell";

export { TOPUP_MIN_USD, TOPUP_MAX_USD, lowBalance, parseTopUpAmount } from "./money";

// The wallet is the reseller ledger, all in integer USD cents. A client pays
// DevMate through Ziina and the balance draws down against real Retell call
// spend. Retell exposes no balance API, so the wallet never claims to show a
// live Retell balance — only what was spent. Twilio's live balance is read
// through its API at request time (see ./twilio.ts).

const DAY = 86_400_000;

export type WalletKind = "topup" | "drawdown" | "refund" | "adjustment";

export interface WalletTransaction {
  id: string;
  kind: WalletKind;
  amount_cents: number;
  status: "pending" | "completed" | "failed";
  reference: string;
  ziina_payment_intent_id: string | null;
  retell_call_id: string | null;
  note: string | null;
  created_by: string | null;
  created_at: string;
}

interface WalletBalanceRow {
  workspace_id: string;
  balance_cents: number;
  updated_at: string;
}

export interface ZiinaIntentRow {
  id: string;
  workspace_id: string;
  amount_cents: number;
  currency: string;
  status: "pending" | "completed" | "failed" | "canceled";
  created_by: string | null;
  created_at: string;
  completed_at: string | null;
}

export async function getWalletBalance(workspaceId: string): Promise<number> {
  const rows = await sb<WalletBalanceRow[]>(`wallet_balances?workspace_id=eq.${q(workspaceId)}&select=balance_cents`);
  return rows[0]?.balance_cents ?? 0;
}

export async function listWalletTransactions(workspaceId: string, limit = 50): Promise<WalletTransaction[]> {
  return sb<WalletTransaction[]>(
    `wallet_transactions?workspace_id=eq.${q(workspaceId)}&select=*&order=created_at.desc&limit=${limit}`,
  );
}

/**
 * Post one ledger entry and move the balance, atomically. Idempotent on
 * (workspace, reference) — a second call with the same reference returns
 * applied = false and changes nothing (Ziina retries its webhook up to 3
 * times; the daily reconcile re-reads the same calls).
 */
export async function postTransaction(input: {
  workspaceId: string;
  kind: WalletKind;
  amountCents: number;
  reference: string;
  ziinaPaymentIntentId?: string | null;
  retellCallId?: string | null;
  note?: string | null;
  createdBy?: string | null;
}): Promise<{ applied: boolean; balanceCents: number }> {
  const rows = await sb<{ applied: boolean; new_balance_cents: number }[]>("rpc/wallet_post_transaction", {
    method: "POST",
    body: {
      p_workspace_id: input.workspaceId,
      p_kind: input.kind,
      p_amount_cents: input.amountCents,
      p_reference: input.reference,
      p_ziina_payment_intent_id: input.ziinaPaymentIntentId ?? null,
      p_retell_call_id: input.retellCallId ?? null,
      p_note: input.note ?? null,
      p_created_by: input.createdBy ?? null,
    },
  });
  return { applied: rows[0]?.applied ?? false, balanceCents: rows[0]?.new_balance_cents ?? 0 };
}

// ---------- Ziina payment intents ----------

export async function getZiinaIntent(id: string): Promise<ZiinaIntentRow | null> {
  const rows = await sb<ZiinaIntentRow[]>(`ziina_payment_intents?id=eq.${q(id)}&select=*`);
  return rows[0] ?? null;
}

/** Remember an intent this portal created, so the webhook can tell which workspace paid. */
export async function recordZiinaIntent(input: {
  id: string;
  workspaceId: string;
  amountCents: number;
  createdBy?: string | null;
}): Promise<void> {
  await sb("ziina_payment_intents", {
    method: "POST",
    prefer: "resolution=ignore-duplicates",
    body: {
      id: input.id,
      workspace_id: input.workspaceId,
      amount_cents: input.amountCents,
      currency: "USD",
      status: "pending",
      created_by: input.createdBy ?? null,
    },
  });
}

export async function markZiinaIntent(id: string, status: "completed" | "failed" | "canceled"): Promise<void> {
  await sb(`ziina_payment_intents?id=eq.${q(id)}`, {
    method: "PATCH",
    body: { status, ...(status === "completed" ? { completed_at: new Date().toISOString() } : {}) },
  });
}

// ---------- Retell spend ----------

export interface RetellSpend {
  calls: number;
  costCents: number;
  minutes: number;
  /** Set when Retell isn't connected or couldn't be reached — the card shows this instead of numbers. */
  error?: string;
}

/**
 * What this workspace's agents spent on Retell in the last 30 days — spend,
 * not a live balance (Retell has no balance API). Cached for a minute so a
 * billing page load doesn't hammer Retell.
 */
export async function retellSpend30d(ws?: Workspace): Promise<RetellSpend> {
  const run = async (): Promise<RetellSpend> => {
    const now = Date.now();
    const filter = {
      ...(await baseFilter()),
      start_timestamp: { type: "range", op: "bt", value: [now - 30 * DAY, now] },
    };
    const calls = await listCalls(filter);
    return {
      calls: calls.length,
      costCents: calls.reduce((s, c) => s + (c.cost_cents || 0), 0),
      minutes: Math.round(calls.reduce((s, c) => s + (c.duration_ms || 0), 0) / 60_000),
    };
  };
  try {
    return ws ? await inWorkspace(ws.id, () => cached("billing-spend", 60_000, run)) : await cached("billing-spend", 60_000, run);
  } catch (e) {
    return { calls: 0, costCents: 0, minutes: 0, error: e instanceof Error ? e.message : "Couldn't load Retell spend" };
  }
}

// ---------- daily reconcile ----------

export interface ReconcileResult {
  calls: number;
  newDrawdowns: number;
  drawdownCents: number;
  /** Set when this workspace was skipped (usually: Retell not connected). */
  skipped: string | null;
}

/**
 * Record Retell spend as wallet drawdowns for one workspace (last 36 hours,
 * deduped by call id — re-running it changes nothing). Calls that cost $0 are
 * skipped. A workspace that never topped up can go negative: that is what it
 * owes DevMate, shown in red on the billing card.
 */
export async function reconcileWorkspace(ws: Workspace): Promise<ReconcileResult> {
  try {
    const calls = await inWorkspace(ws.id, async () => {
      const now = Date.now();
      const filter = {
        ...(await baseFilter()),
        start_timestamp: { type: "range", op: "bt", value: [now - 36 * 60 * 60 * 1000, now] },
      };
      return listCalls(filter);
    });
    let newDrawdowns = 0;
    let drawdownCents = 0;
    for (const call of calls) {
      const cents = call.cost_cents || 0;
      if (cents <= 0) continue;
      const r = await postTransaction({
        workspaceId: ws.id,
        kind: "drawdown",
        amountCents: -cents,
        reference: `retell:${call.id}`,
        retellCallId: call.id,
        note: `Retell call ${call.id}${call.agent_name ? ` (${call.agent_name})` : ""}`,
      });
      if (r.applied) {
        newDrawdowns++;
        drawdownCents += cents;
      }
    }
    return { calls: calls.length, newDrawdowns, drawdownCents, skipped: null };
  } catch (e) {
    return { calls: 0, newDrawdowns: 0, drawdownCents: 0, skipped: e instanceof Error ? e.message : "Reconcile failed" };
  }
}

/** Reconcile every active workspace. Used by the daily cron and the admin manual trigger. */
export async function reconcileAllWorkspaces(): Promise<Record<string, ReconcileResult>> {
  const results: Record<string, ReconcileResult> = {};
  for (const ws of await listWorkspaces()) {
    if (ws.status !== "active") continue;
    results[ws.id] = await reconcileWorkspace(ws);
  }
  return results;
}
