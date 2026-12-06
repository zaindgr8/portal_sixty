import { NextResponse } from "next/server";
import { body, fail, requireManager, sameOrigin } from "@/lib/tenant/api";
import { currentWorkspace } from "@/lib/tenant/workspaces";
import { getPaymentIntent } from "@/lib/billing/ziina";
import { getWalletBalance, getZiinaIntent, markZiinaIntent, postTransaction } from "@/lib/billing/wallet";

export const dynamic = "force-dynamic";

// Owners and admins only: confirm a top-up after returning from Ziina's
// checkout. The webhook usually credits the wallet first; this covers a slow
// or missed webhook. It never trusts the redirect alone — it asks Ziina for
// the intent and credits the wallet only when Ziina says `completed`.
export async function POST(req: Request) {
  const g = await requireManager();
  if ("response" in g) return g.response;
  if (!sameOrigin(req)) return fail("Bad origin", 403);
  const b = await body<{ paymentIntentId: string }>(req);
  const intentId = String(b.paymentIntentId ?? "").trim();
  if (!intentId) return fail("Missing payment reference.");
  const ws = await currentWorkspace();
  const row = await getZiinaIntent(intentId);
  if (!row || row.workspace_id !== ws.id) return fail("Payment not found.", 404);
  if (row.status === "completed") {
    return NextResponse.json(
      { credited: false, alreadyCredited: true, balanceCents: await getWalletBalance(ws.id) },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  let intent;
  try {
    intent = await getPaymentIntent(intentId);
  } catch {
    return fail("Couldn't confirm with Ziina yet — the payment may still be processing. The wallet updates automatically once it completes.");
  }
  if (intent.status !== "completed") {
    return NextResponse.json({ credited: false, status: intent.status }, { headers: { "Cache-Control": "no-store" } });
  }
  if (intent.currency_code !== "USD" || intent.amount !== row.amount_cents) {
    console.error("[billing confirm] amount mismatch for intent", intentId, { got: intent.amount, expected: row.amount_cents });
    return fail("The payment amount doesn't match — ask the Sixty team to check this payment.");
  }
  const r = await postTransaction({
    workspaceId: ws.id,
    kind: "topup",
    amountCents: row.amount_cents,
    reference: `ziina:${intentId}`,
    ziinaPaymentIntentId: intentId,
    note: "Wallet top-up via Ziina",
    createdBy: g.user.username,
  });
  if (r.applied) await markZiinaIntent(intentId, "completed");
  return NextResponse.json(
    { credited: r.applied, alreadyCredited: !r.applied, balanceCents: r.balanceCents },
    { headers: { "Cache-Control": "no-store" } },
  );
}
