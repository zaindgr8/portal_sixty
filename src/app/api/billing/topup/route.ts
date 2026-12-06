import { NextResponse } from "next/server";
import { body, fail, originOf, requireManager, sameOrigin } from "@/lib/tenant/api";
import { currentWorkspace } from "@/lib/tenant/workspaces";
import { createPaymentIntent } from "@/lib/billing/ziina";
import { parseTopUpAmount, recordZiinaIntent } from "@/lib/billing/wallet";

export const dynamic = "force-dynamic";

// Owners and admins only: start a wallet top-up. Creates a Ziina payment intent
// (USD) and returns its hosted checkout URL; the wallet is credited only when
// Ziina reports the intent `completed` (webhook, or the confirm step on return).
export async function POST(req: Request) {
  const g = await requireManager();
  if ("response" in g) return g.response;
  if (!sameOrigin(req)) return fail("Bad origin", 403);
  const b = await body<{ amountUsd: number }>(req);
  const parsed = parseTopUpAmount(b.amountUsd);
  if ("error" in parsed) return fail(parsed.error);
  const amountCents = parsed.cents;
  const ws = await currentWorkspace();
  const base = originOf(req);
  let intent;
  try {
    intent = await createPaymentIntent({
      amountCents,
      message: `Sixty wallet top-up — ${ws.name} ($${(amountCents / 100).toFixed(2)})`,
      successUrl: `${base}/settings?tab=billing&topup=success&pi={PAYMENT_INTENT_ID}`,
      cancelUrl: `${base}/settings?tab=billing&topup=cancelled`,
      failureUrl: `${base}/settings?tab=billing&topup=failed`,
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Couldn't start the payment.");
  }
  if (!intent.redirect_url) return fail("Ziina didn't return a checkout URL. Try again.");
  await recordZiinaIntent({ id: intent.id, workspaceId: ws.id, amountCents, createdBy: g.user.username });
  return NextResponse.json(
    { paymentIntentId: intent.id, redirectUrl: intent.redirect_url, embeddedUrl: intent.embedded_url ?? null },
    { headers: { "Cache-Control": "no-store" } },
  );
}
