# Sixty portal: working rules

## Keep Vercel light (this portal once used up the whole Vercel plan)
Vercel bills function time (GB-hours), invocations and data transfer. Every change must keep all three low.

- **No long-lived connections on Vercel.** No server-sent events, websockets or streaming responses that stay open.
  `/api/whatsapp/events` answers 204 on Vercel (`serverless` from `src/lib/throttle.ts`); keep it that way.
- **No background timers on Vercel.** `setInterval` in server code must be skipped when `process.env.VERCEL` is set.
  Recurring work goes in the daily cron (`/api/proptech/cron`, `vercel.json`) or runs after a request with `after()`.
- **Throttle work triggered by page loads.** Anything a refresh kicks off (syncs, backfills, AI) runs at most once a
  minute per workspace: `allow(key, ms)` from `src/lib/throttle.ts`.
- **Polling:** 4 s minimum while something is actively running, 30 s or more otherwise, only while the tab is visible,
  and stop as soon as the work is done. Never poll "just in case".
- **Files never pass through Vercel.** Browsers, portals and feeds get files from Supabase Storage with signed URLs
  (or a 302 to one). Uploads go browser → storage via a signed upload link (`signUpload`). Only small, user-triggered
  downloads (bundle PDF, photos zip) may stream through a function. `tests/vercel-budget.test.ts` enforces this.
- **Heavy work stays off Vercel.** Video generation and rendering, large AI batches and image processing at scale run
  on an external API or worker; the portal only queues the job and stores the result in Supabase Storage.
- **Keep `maxDuration` as low as the work needs.** 300 s only for AI and portal jobs that genuinely need it.
- **WhatsApp is inbound-only and event-driven.** Work starts when a message arrives (Twilio webhook →
  `/api/webhooks/twilio`, which saves it, forwards to n8n and then catches up from Twilio since the last stored
  message). Page loads only read the database. No scheduled outbound sends (the n8n "Freya outbound" workflow is off).
- **Stay within Vercel Hobby limits** (monthly): 360 GB-hrs provisioned memory, 4 h active CPU, 1,000,000
  invocations, 100 GB fast data transfer, 10 GB origin transfer; functions max 300 s, 2 GB. Daily cron only, no
  always-on work. In Nov 2026 an always-on WhatsApp poller alone burned 371 GB-hrs and got the account paused.
- **Cache what doesn't change** (`Cache-Control: private, max-age=31536000, immutable` for media).

## Other rules
- Ask before adding paid services, changing auth, or running destructive database migrations.
- Owner details (name, Emirates ID / passport, phone) are never published, never sent to portals or the extension,
  and shown only to agency admins. One narrow exception, approved Dec 2026: the title deed / Oqood and Form A
  files may go through the extension to dubailand.gov.ae for a listing with an open Trakheesi application
  (`/api/ext/listings/[id]/document/[mediaId]`, logged). Never the owner's ID card, never to any other site.
- Sixty never pays: the extension stops at any pay / payment / checkout / fee button.
- Every agency's data is separate (`workspace_id` on every query).
