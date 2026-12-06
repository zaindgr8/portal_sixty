// Workspace billing: webhook signatures, top-up amounts, low-balance rule.
import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { verifyWebhookSignature } from "@/lib/billing/ziina";
import { lowBalance, parseTopUpAmount } from "@/lib/billing/money";

describe("Ziina webhook signature", () => {
  const body = '{"event":"payment_intent.status.updated","data":{"id":"pi_123","status":"completed"}}';
  const secret = "test-secret-for-this-test-only";
  const good = createHmac("sha256", secret).update(body, "utf8").digest("hex");

  it("accepts the HMAC Ziina sends", () => {
    process.env.ZIINA_WEBHOOK_SECRET = secret;
    expect(verifyWebhookSignature(body, good)).toBe(true);
  });

  it("rejects a tampered body", () => {
    process.env.ZIINA_WEBHOOK_SECRET = secret;
    expect(verifyWebhookSignature(body.replace("completed", "failed"), good)).toBe(false);
  });

  it("rejects a wrong secret, a missing header and a malformed header", () => {
    process.env.ZIINA_WEBHOOK_SECRET = "a-different-secret";
    expect(verifyWebhookSignature(body, good)).toBe(false);
    process.env.ZIINA_WEBHOOK_SECRET = secret;
    expect(verifyWebhookSignature(body, null)).toBe(false);
    expect(verifyWebhookSignature(body, "not-hex")).toBe(false);
    expect(verifyWebhookSignature(body, good.toUpperCase())).toBe(true); // hex is case-insensitive
  });

  it("fails closed when no secret is configured", () => {
    delete process.env.ZIINA_WEBHOOK_SECRET;
    expect(verifyWebhookSignature(body, good)).toBe(false);
  });
});

describe("top-up amounts (USD cents)", () => {
  it("converts dollars to cents", () => {
    expect(parseTopUpAmount(50)).toEqual({ cents: 5000 });
    expect(parseTopUpAmount("25.5")).toEqual({ cents: 2550 });
    expect(parseTopUpAmount(2)).toEqual({ cents: 200 });
    expect(parseTopUpAmount(5000)).toEqual({ cents: 500000 });
  });

  it("rejects below the $2 floor, above the $5,000 cap, and junk", () => {
    expect(parseTopUpAmount(1.99)).toEqual({ error: "Top up between $2 and $5000." });
    expect(parseTopUpAmount(5000.01)).toEqual({ error: "Top up between $2 and $5000." });
    expect(parseTopUpAmount(10.005)).toEqual({ error: "Use at most 2 decimal places." });
    expect(parseTopUpAmount("abc")).toEqual({ error: "Enter an amount in USD." });
    expect(parseTopUpAmount(undefined)).toEqual({ error: "Enter an amount in USD." });
  });
});

describe("low balance (a week of burn)", () => {
  it("flags negative wallets and thin ones", () => {
    expect(lowBalance(-100, 0)).toBe(true);
    expect(lowBalance(500, 3000)).toBe(true); // $5 left, $1/day burn — under a week ($7)
    expect(lowBalance(0, 0)).toBe(false); // nothing spent yet, nothing owed
    expect(lowBalance(10000, 3000)).toBe(false); // $100 left, $1/day burn
    expect(lowBalance(21000, 90000)).toBe(false); // $210 left, $30/day burn — exactly a week
    expect(lowBalance(20999, 90000)).toBe(true); // one cent under a week
  });
});
