import { NextResponse } from "next/server";
import { q, sb } from "@/lib/supabase";
import { requirePlatformAdmin } from "@/lib/tenant/api";
import { listWorkspaces, retellCreds, twilioCreds } from "@/lib/tenant/workspaces";
import { getWalletBalance, lowBalance, retellSpend30d } from "@/lib/billing/wallet";
import { twilioBilling } from "@/lib/billing/twilio";

export const dynamic = "force-dynamic";

// Platform admin only: every workspace's wallet, Retell spend and Twilio
// balance, with a flag where attention is needed. Retell's own credit balance
// can't be read (no API), so the flag covers the wallet and Twilio only:
// a negative or nearly-empty wallet, or a Twilio balance under $5.
export async function GET() {
  const g = await requirePlatformAdmin();
  if ("response" in g) return g.response;
  const rows = [];
  for (const ws of await listWorkspaces()) {
    const [balanceCents, retell, twilio, lastTopup] = await Promise.all([
      getWalletBalance(ws.id),
      retellSpend30d(ws),
      twilioBilling(ws),
      sb<{ created_at: string }[]>(
        `wallet_transactions?workspace_id=eq.${q(ws.id)}&kind=eq.topup&status=eq.completed&select=created_at&order=created_at.desc&limit=1`,
      ),
    ]);
    const twilioLow = Boolean(twilio && !twilio.error && twilio.balanceMinor < 500);
    rows.push({
      id: ws.id,
      name: ws.name,
      status: ws.status,
      plan: ws.plan,
      balanceCents,
      retellSpend30dCents: retell.costCents,
      retellCalls30d: retell.calls,
      retellConnected: Boolean(retellCreds(ws)),
      retellError: retell.error ?? null,
      twilioConnected: Boolean(twilioCreds(ws)),
      twilioBalanceMinor: twilio && !twilio.error ? twilio.balanceMinor : null,
      twilioCurrency: twilio?.currency ?? null,
      twilioError: twilio?.error ?? null,
      lastTopupAt: lastTopup[0]?.created_at ?? null,
      needsAttention: lowBalance(balanceCents, retell.costCents) || twilioLow,
    });
  }
  return NextResponse.json({ workspaces: rows }, { headers: { "Cache-Control": "no-store" } });
}
