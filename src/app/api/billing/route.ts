import { NextResponse } from "next/server";
import { requireUser } from "@/lib/tenant/api";
import { currentWorkspace, retellCreds, twilioCreds } from "@/lib/tenant/workspaces";
import { getWalletBalance, listWalletTransactions, lowBalance, retellSpend30d } from "@/lib/billing/wallet";
import { twilioBilling } from "@/lib/billing/twilio";
import { ziinaConfigured } from "@/lib/billing/ziina";

export const dynamic = "force-dynamic";

// Everything the Billing tab shows for the signed-in workspace, in USD.
// The wallet balance is what the client has paid DevMate; Retell spend is what
// their agents spent in the last 30 days (Retell has no balance API, so this is
// spend, never a live Retell balance); Twilio's balance is live from its API.
export async function GET() {
  const g = await requireUser();
  if ("response" in g) return g.response;
  const ws = await currentWorkspace();
  const [balanceCents, transactions, retell, twilio] = await Promise.all([
    getWalletBalance(ws.id),
    listWalletTransactions(ws.id, 50),
    retellSpend30d(ws),
    twilioBilling(ws),
  ]);
  return NextResponse.json(
    {
      workspace: { id: ws.id, name: ws.name },
      currency: "USD",
      balanceCents,
      lowBalance: lowBalance(balanceCents, retell.costCents),
      retell: { ...retell, connected: Boolean(retellCreds(ws)) },
      twilio: { ...(twilio ?? null), connected: Boolean(twilioCreds(ws)) },
      transactions,
      ziinaConfigured: ziinaConfigured(),
      canManage: g.user.role === "owner" || g.user.role === "admin" || g.user.platformAdmin,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
