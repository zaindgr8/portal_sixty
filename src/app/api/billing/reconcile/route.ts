import { timingSafeEqual } from "node:crypto";
import { requirePlatformAdmin, sameOrigin } from "@/lib/tenant/api";
import { reconcileAllWorkspaces } from "@/lib/billing/wallet";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Daily: record Retell call spend as wallet drawdowns for every active
// workspace (last 36 hours, deduped by call id — re-running it changes
// nothing). Vercel Cron calls GET with "Authorization: Bearer <CRON_SECRET>"
// (Vercel Cron sends this itself); a platform admin can also trigger it with POST.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  const got = req.headers.get("authorization") ?? "";
  const want = `Bearer ${secret}`;
  if (!secret || got.length !== want.length || !timingSafeEqual(Buffer.from(got), Buffer.from(want))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  return Response.json({ ok: true, workspaces: await reconcileAllWorkspaces() });
}

export async function POST(req: Request) {
  const g = await requirePlatformAdmin();
  if ("response" in g) return g.response;
  if (!sameOrigin(req)) return Response.json({ error: "Bad origin" }, { status: 403 });
  return Response.json({ ok: true, workspaces: await reconcileAllWorkspaces() });
}
