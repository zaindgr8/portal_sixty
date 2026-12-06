import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

// Ziina (UAE payment gateway): Payment Intents + webhooks.
// Docs: https://docs.ziina.com — Payment Intent API, Webhooks.
//
// Money is USD throughout: the wallet, the billing card and the top-up amounts
// are all USD. Ziina charges the card in USD and settles to DevMate's bank
// account in AED at Ziina's own rate — that conversion happens on Ziina's side,
// outside the wallet, so no conversion rate lives in this codebase.
//
// Secrets come from the environment only (ZIINA_API_TOKEN, ZIINA_WEBHOOK_SECRET).
// Nothing in here — or anywhere in this repo — may hold a real token or key.

const BASE = "https://api-v2.ziina.com/api";

const token = () => (process.env.ZIINA_API_TOKEN || "").trim();
export const ziinaConfigured = () => Boolean(token());

export type ZiinaIntentStatus =
  | "requires_payment_instrument"
  | "requires_user_action"
  | "pending"
  | "completed"
  | "failed"
  | "canceled";

export interface ZiinaIntent {
  id: string;
  account_id?: string;
  amount: number; // minor units (cents for USD)
  currency_code: string;
  status: ZiinaIntentStatus;
  redirect_url?: string;
  embedded_url?: string;
}

async function ziina<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const t = token();
  if (!t) throw new Error("Billing isn't set up yet (ZIINA_API_TOKEN).");
  const res = await fetch(`${BASE}${path}`, {
    method: init?.method ?? "GET",
    cache: "no-store",
    headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error_message: text };
  }
  if (!res.ok) {
    const msg =
      (data as { error_message?: string; message?: string })?.error_message ||
      (data as { message?: string })?.message ||
      `Ziina error ${res.status}`;
    throw new Error(msg);
  }
  return data as T;
}

/**
 * Create a USD payment intent. Amounts are USD cents ($10.50 = 1050).
 * Minimum $2 (Ziina's floor is 2 in minor units). Always a live charge —
 * there is no test flag here; Ziina test intents are for local checks only.
 */
export async function createPaymentIntent(input: {
  amountCents: number;
  message: string;
  successUrl: string;
  cancelUrl: string;
  failureUrl: string;
}): Promise<ZiinaIntent> {
  return ziina<ZiinaIntent>("/payment_intent", {
    method: "POST",
    body: {
      amount: input.amountCents,
      currency_code: "USD",
      message: input.message,
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      failure_url: input.failureUrl,
      test: false,
    },
  });
}

/** Fetch one intent from Ziina — the source of truth when confirming a payment. */
export async function getPaymentIntent(id: string): Promise<ZiinaIntent> {
  return ziina<ZiinaIntent>(`/payment_intent/${encodeURIComponent(id)}`);
}

// ---------- webhooks ----------

/** Ziina delivers from four published IPs; anything else is not Ziina. */
export const ZIINA_WEBHOOK_IPS = new Set([
  "3.29.184.186",
  "3.29.190.95",
  "20.233.47.127",
  "13.202.161.181",
]);

/**
 * Verify the X-Hmac-Signature header: hex HMAC-SHA256 of the raw request body,
 * keyed with the secret chosen when the webhook was registered. Fails closed —
 * without ZIINA_WEBHOOK_SECRET set, no delivery can be trusted.
 */
export function verifyWebhookSignature(rawBody: string, signature: string | null): boolean {
  const secret = (process.env.ZIINA_WEBHOOK_SECRET || "").trim();
  if (!secret) return false;
  if (!signature || !/^[0-9a-fA-F]{64}$/.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest();
  const received = Buffer.from(signature, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}
