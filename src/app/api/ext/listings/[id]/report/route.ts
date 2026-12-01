import { extGuard } from "@/lib/proptech/extension";
import { extJson } from "@/lib/proptech/ext-server";
import { audit, getListing, logPortalEvent, setPortalListing, updateListing } from "@/lib/proptech/store";
import { validateFor } from "@/lib/proptech/publish";
import { EXT_PREFIX } from "@/lib/proptech/manual";
import { readPermit } from "@/lib/proptech/schema";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ id: string }> };

// What the extension did on the portal: filled the form, the agent submitted it (with the new listing link), or it failed.
// Everything lands in the listing's event log, so the portal shows what happened in Chrome.
export async function POST(req: Request, { params }: P) {
  const c = await extGuard(req);
  if (c instanceof Response) return c;
  const id = (await params).id;
  const l = await getListing(c.ws.id, id);
  if (!l) return extJson({ error: "Listing not found." }, 404);
  const b = (await req.json().catch(() => ({}))) as { portal?: string; event?: string; url?: string; filled?: number; missing?: string[]; error?: string; page?: string; permit?: string; expiry?: string };
  if (b.portal === "trakheesi") return trakheesi(c, l, b);
  const portal = b.portal === "propertyfinder" || b.portal === "bayut" ? b.portal : null;
  if (!portal) return extJson({ error: "Pick propertyfinder or bayut." }, 400);
  const event = ["filled", "posted", "failed"].includes(String(b.event)) ? String(b.event) : null;
  if (!event) return extJson({ error: "Unknown event." }, 400);
  const detail = { by: c.user.username, filled: b.filled, missing: (b.missing ?? []).slice(0, 40), page: String(b.page ?? "").slice(0, 300), url: String(b.url ?? "").slice(0, 500) || undefined };
  if (event === "posted") {
    const v = await validateFor(c.ws.id, l, [portal]);
    if (!v.ok) return extJson({ error: "This listing doesn't pass the checks yet. Open it in Sixty and fix the checklist.", issues: v.issues }, 422);
    await setPortalListing(c.ws.id, id, portal, { status: "live", externalId: `${EXT_PREFIX}${detail.url || "posted"}`, lastError: null });
    if (l.status !== "published") await updateListing(c.ws.id, id, { status: "published", approved_at: new Date().toISOString(), approved_by: c.user.username });
    await audit(c.ws.id, id, c.user.username, "publish", { portals: [portal], via: "extension", url: detail.url ?? null });
  }
  if (event === "failed") {
    const msg = String(b.error ?? "The extension couldn't finish.").slice(0, 500);
    await setPortalListing(c.ws.id, id, portal, { status: "queued", lastError: { code: "EXTENSION", message: msg, plain: `The Chrome extension stopped: ${msg}` } });
  }
  await logPortalEvent(c.ws.id, { listingId: id, portal, action: `ext_${event}`, ok: event !== "failed", request: detail, error: event === "failed" ? String(b.error ?? "") : null });
  return extJson({ ok: true });
}

// Trakheesi application: filled on DLD, submitted (and paid) by the agent, then the permit number DLD issued.
async function trakheesi(c: { ws: { id: string }; user: { username: string } }, l: { id: string; permitRequest?: { status: string } | null; fieldSource: Record<string, unknown>; fieldConfidence: Record<string, number> }, b: { event?: string; page?: string; filled?: number; permit?: string; expiry?: string }) {
  const ws = c.ws.id, by = c.user.username, at = new Date().toISOString();
  const page = String(b.page ?? "").slice(0, 300);
  if (b.event === "filled") {
    await updateListing(ws, l.id, { permit_request: { ...(l.permitRequest ?? {}), status: "filled", by, at, page } });
  } else if (b.event === "submitted") {
    await updateListing(ws, l.id, { permit_request: { status: "submitted", by, at, page }, permit_applied_at: at });
    await audit(ws, l.id, by, "permit_applied", { via: "extension" });
  } else if (b.event === "permit") {
    const permit = readPermit({ number: b.permit, expiry: b.expiry });
    if (!permit) return extJson({ error: "That doesn't look like a permit number (letters, digits and dashes)." }, 422);
    await updateListing(ws, l.id, {
      permit_number: permit.number, ...(permit.expiry ? { permit_expiry: permit.expiry } : {}),
      permit_request: { status: "issued", by, at, page },
      field_source: { ...l.fieldSource, permit_number: { source: "agent" }, ...(permit.expiry ? { permit_expiry: { source: "agent" } } : {}) },
      field_confidence: { ...l.fieldConfidence, permit_number: 1, ...(permit.expiry ? { permit_expiry: 1 } : {}) },
    });
    await audit(ws, l.id, by, "permit_issued", { via: "extension", number: permit.number, expiry: permit.expiry });
  } else return extJson({ error: "Unknown event." }, 400);
  await logPortalEvent(ws, { listingId: l.id, portal: "trakheesi", action: `ext_permit_${b.event}`, ok: true, request: { by, page, filled: b.filled } });
  return extJson({ ok: true });
}
