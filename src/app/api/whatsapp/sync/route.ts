import { NextResponse, after } from "next/server";
import { importHistory, twilioConfigured } from "@/lib/whatsapp/twilio";
import { catchUp } from "@/lib/whatsapp/poller";
import { backfillLeads } from "@/lib/whatsapp/leads";
import { bindWorkspace } from "@/lib/tenant/context";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// Pull past WhatsApp messages from Twilio's message log.
export async function POST(req: Request) {
  if (!(await twilioConfigured())) return NextResponse.json({ error: "Connect WhatsApp first (Workspace settings → Connections)." }, { status: 400 });
  const { limit = 1000, full = false } = (await req.json().catch(() => ({}))) as { limit?: number; full?: boolean };
  try {
    // Default: everything since the last stored message (fills any gap). { full: true } re-reads the history.
    const imported = full ? await importHistory(Math.min(limit, 5000)) : await catchUp({ limit: Math.min(limit, 5000) });
    const run = await bindWorkspace();
    after(() => run(backfillLeads).catch((err) => console.error("[leads]", err)));
    return NextResponse.json({ imported });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Sync failed" }, { status: 502 });
  }
}
