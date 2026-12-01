import { guard, handle, json, fail } from "@/lib/proptech/access";
import { audit, getListing, getListingRow, maskOwner, readOwner, toListing, updateListing } from "@/lib/proptech/store";
import { loadBundle, permitBlock } from "@/lib/proptech/server";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ id: string }> };

// "Copy permit application data". Owner details are only unmasked for agency admins.
export const GET = handle(async (req: Request, { params }: P) => {
  const c = await guard(req);
  if (c instanceof Response) return c;
  const row = await getListingRow(c.ws.id, (await params).id);
  if (!row) return fail("Listing not found.", 404);
  const owner = readOwner(row);
  return json({ text: permitBlock(toListing(row), c.admin ? owner : maskOwner(owner), c.ws.name) });
});

// Compliance tracking and the Trakheesi application:
//   { action: "request" }  queue the application for the Sixty Chrome extension (only when every check passes)
//   { action: "cancel" }   take it out of the extension
//   { applied: true|false } "I've applied on Trakheesi" (or undo), for applications made by hand
export const POST = handle(async (req: Request, { params }: P) => {
  const c = await guard(req);
  if (c instanceof Response) return c;
  const id = (await params).id;
  if (!(await getListing(c.ws.id, id))) return fail("Listing not found.", 404);
  const b = (await req.json().catch(() => ({}))) as { applied?: boolean; action?: string };
  if (b.action === "request") {
    const bundle = await loadBundle(c, id);
    if (!bundle) return fail("Listing not found.", 404);
    if (!bundle.compliance.ready.ok) return fail("Fix these before applying for the permit.", 422, { items: bundle.compliance.ready.items.filter((x) => !x.ok) });
    await updateListing(c.ws.id, id, { permit_request: { status: "waiting", by: c.user.username, at: new Date().toISOString() } });
    await audit(c.ws.id, id, c.user.username, "permit_requested", { via: "extension" });
    return json({ ok: true });
  }
  if (b.action === "cancel") {
    await updateListing(c.ws.id, id, { permit_request: null });
    await audit(c.ws.id, id, c.user.username, "permit_request_cancelled");
    return json({ ok: true });
  }
  const applied = b.applied !== false;
  await updateListing(c.ws.id, id, { permit_applied_at: applied ? new Date().toISOString() : null });
  await audit(c.ws.id, id, c.user.username, applied ? "permit_applied" : "permit_applied_undo");
  return json({ ok: true });
});
