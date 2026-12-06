import { getZiinaIntent, markZiinaIntent, postTransaction } from "@/lib/billing/wallet";
import { ZIINA_WEBHOOK_IPS, verifyWebhookSignature } from "@/lib/billing/ziina";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// Ziina → us: a payment intent changed status. Only `completed` credits a
// wallet, and only for an intent this portal created (looked up by id —
// Ziina's payload carries no workspace of its own). Ziina retries non-2xx
// responses 3 times, so every understood delivery returns 200; the credit
// itself is idempotent on the intent id, so a duplicate delivery is harmless.
export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifyWebhookSignature(raw, req.headers.get("x-hmac-signature"))) {
    return Response.json({ error: "Invalid signature" }, { status: 401 });
  }
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded && !ZIINA_WEBHOOK_IPS.has(forwarded)) {
    console.error("[ziina webhook] rejected sender IP", forwarded);
    return Response.json({ error: "Unexpected sender" }, { status: 403 });
  }
  let payload: { event?: string; data?: Record<string, unknown> };
  try {
    payload = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (payload.event !== "payment_intent.status.updated") {
    // Refunds and anything else: logged, not acted on. A refunded top-up needs
    // a manual wallet adjustment (see docs/billing.md).
    console.log("[ziina webhook] ignoring event", payload.event);
    return Response.json({ ok: true, ignored: true });
  }
  const data = payload.data ?? {};
  const intentId = String(data.id ?? "");
  const status = String(data.status ?? "");
  if (!intentId || status !== "completed") return Response.json({ ok: true, ignored: true });
  const row = await getZiinaIntent(intentId);
  if (!row) {
    console.log("[ziina webhook] unknown payment intent", intentId);
    return Response.json({ ok: true, ignored: true });
  }
  if (row.status === "completed") return Response.json({ ok: true, already: true });
  if (data.currency_code && data.currency_code !== "USD") {
    console.error("[ziina webhook] unexpected currency for intent", intentId, data.currency_code);
    return Response.json({ ok: true, ignored: true });
  }
  const amount = Number(data.amount);
  if (!Number.isFinite(amount) || amount !== row.amount_cents) {
    console.error("[ziina webhook] amount mismatch for intent", intentId, { got: data.amount, expected: row.amount_cents });
    return Response.json({ ok: true, ignored: true });
  }
  const r = await postTransaction({
    workspaceId: row.workspace_id,
    kind: "topup",
    amountCents: row.amount_cents,
    reference: `ziina:${intentId}`,
    ziinaPaymentIntentId: intentId,
    note: "Wallet top-up via Ziina",
  });
  if (r.applied) await markZiinaIntent(intentId, "completed");
  return Response.json({ ok: true, credited: r.applied });
}
