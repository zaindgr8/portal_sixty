# Workspace billing — USD wallets topped up through Ziina

## The model (reseller)

Retell has no public balance or top-up API and no credit-balance webhook.
Billing is prepaid credits; at $0, calls stop with a 402. So DevMate's card
stays on file in Retell (Auto Recharge on, in Retell's dashboard) and the
client pays DevMate inside the portal instead:

1. The client tops up their workspace wallet (USD) on Workspace settings →
   Billing, paying by card / Apple Pay / Google Pay through Ziina.
2. The wallet draws down automatically against real Retell call spend —
   `/api/billing/reconcile` runs daily (Vercel Cron, 05:00) and records one
   drawdown per call from the call costs the portal already reads.
3. Twilio joins the same billing card: its live balance **is** readable
   through Twilio's API. Twilio has no add-funds API either, so it is funded
   the same way — DevMate pays Twilio (Auto Recharge / Console) from wallet
   money. Twilio is prepay: at $0 the account suspends outright.

All money is integer USD cents. Face value, no margin: a $50 top-up is $50
in the wallet, and $50 of Retell spend draws it to $0.

## Currency — read this

The wallet, the billing card and the top-up amounts are all USD. Ziina
charges the client's card in USD and settles to DevMate's bank account in AED
at Ziina's own rate. The USD wallet is the billing record; that conversion
happens on Ziina's side, outside the wallet. There is no conversion rate in
this codebase.

## Setup (after this PR merges)

1. Run `supabase/billing.sql` once in Supabase → SQL Editor (safe to re-run).
2. In Vercel → project → Settings → Environment Variables, set:
   - `ZIINA_API_TOKEN` — from ziina.com/business/connect. The token needs
     the `write_payment_intents` scope (and `write_webhooks` for step 3).
   - `ZIINA_WEBHOOK_SECRET` — choose any long random string (e.g.
     `openssl rand -hex 32`). Without it the webhook refuses every delivery.
3. Register the webhook (one per Ziina account — re-registering overwrites
   it), with the same secret as in step 2:

   ```bash
   curl -X POST https://api-v2.ziina.com/api/webhook \
     -H "Authorization: Bearer $ZIINA_API_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"url": "https://portal.devmatesolutions.com/api/webhooks/ziina", "secret": "<ZIINA_WEBHOOK_SECRET>"}'
   ```

   `CRON_SECRET` already exists (used by the PropTech cron); the billing
   reconcile cron reuses it — Vercel Cron sends it automatically.
4. In Retell → Billing, turn **Auto Recharge** on for the workspace(s) the
   portal calls with, on DevMate's card. Same in Twilio → Billing → Auto
   Recharge. Without Auto Recharge, someone on the team has to top Retell /
   Twilio up by hand whenever wallet money lands.
5. Redeploy (Vercel auto-deploys on merge).

## How the pieces fit

| Piece | File |
|---|---|
| Wallet tables + idempotent ledger function | `supabase/billing.sql` |
| Ziina client (intents, webhook signature) | `src/lib/billing/ziina.ts` |
| Wallet, Retell spend, reconcile | `src/lib/billing/wallet.ts` |
| Twilio live balance + burn rate | `src/lib/billing/twilio.ts` |
| Billing summary (workspace) | `src/app/api/billing/route.ts` |
| Create a top-up intent | `src/app/api/billing/topup/route.ts` |
| Confirm after returning from Ziina | `src/app/api/billing/confirm/route.ts` |
| Ziina webhook (credits the wallet) | `src/app/api/webhooks/ziina/route.ts` |
| Daily drawdown reconcile (cron + manual) | `src/app/api/billing/reconcile/route.ts` |
| Admin billing overview | `src/app/api/admin/billing/route.ts` |
| Billing tab + nav | `src/app/(app)/settings/page.tsx`, `src/components/shell/nav.ts` |
| Admin billing section | `src/app/(app)/admin/page.tsx` |

## Rules the code enforces

- **Only `completed` credits the wallet.** The webhook verifies the
  `X-Hmac-Signature` header (hex HMAC-SHA256 of the raw body, keyed with
  `ZIINA_WEBHOOK_SECRET`) and the sender IP against Ziina's four published
  IPs, then looks the intent up in `ziina_payment_intents` (the webhook
  payload carries no workspace of its own) and checks the amount matches
  what the portal asked for. Anything else is logged and ignored.
- **The success redirect is never trusted alone.** Returning from Ziina's
  checkout calls `/api/billing/confirm`, which asks Ziina for the intent and
  credits the wallet only when Ziina says `completed`. This also covers a
  slow or missed webhook.
- **Every credit is idempotent.** `wallet_post_transaction()` keys on
  `(workspace_id, reference)` — `ziina:<intent id>` for top-ups,
  `retell:<call id>` for drawdowns. Ziina retries a webhook 3 times and the
  reconcile re-reads the same calls; replays change nothing.
- **No live Retell balance anywhere.** The card shows "Retell spend — last
  30 days" and says so in plain words. A workspace that never topped up can
  go negative: that is what it owes DevMate, shown in red.
- **Low balance** = wallet negative, or under about a week of the recent
  Retell burn rate. The admin flag also fires when a connected Twilio
  balance drops under $5.

## What this does NOT do

- Refunds: a `refund.status.updated` event is logged and ignored. If a
  top-up is refunded in Ziina, adjust the wallet by hand (an admin can
  insert an `adjustment` transaction with a negative amount through
  `wallet_post_transaction`) — the ledger keeps the record.
- Retell / Twilio top-ups: there is no API for either. Auto Recharge (step
  4) is what keeps calls running; the wallet is the record of who paid what.
- The webhook secret is the only thing standing between Ziina and the
  wallet. If it ever leaks, pick a new one, re-register the webhook with it,
  and update the Vercel env var.
