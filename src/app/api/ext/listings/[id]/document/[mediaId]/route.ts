import { extGuard } from "@/lib/proptech/extension";
import { getListing, listMediaRows, logPortalEvent } from "@/lib/proptech/store";
import { getObject } from "@/lib/proptech/storage";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ id: string; mediaId: string }> };

/** The documents Trakheesi asks for. The owner's ID card is never sent. */
const TRAKHEESI_DOCS = new Set(["form_a", "title_deed", "oqood"]);

// Title deed / Oqood / Form A for the extension to upload on DLD's Trakheesi form. Only for a listing with an
// open permit application, only to the agency's own paired extension, and logged. (The one place owner
// documents leave Sixty through the extension: DLD requires them for the permit.)
export async function GET(req: Request, { params }: P) {
  const c = await extGuard(req);
  if (c instanceof Response) return c;
  const { id, mediaId } = await params;
  const l = await getListing(c.ws.id, id);
  if (!l || !l.permitRequest || l.permitRequest.status === "issued") return new Response("No open permit application for this listing.", { status: 403 });
  const m = (await listMediaRows(c.ws.id, id)).find((x) => String(x.id) === mediaId && !x.removed);
  const kind = m ? (m.kind === "form_a" ? "form_a" : String(m.doc_type ?? "")) : "";
  if (!m || !TRAKHEESI_DOCS.has(kind)) return new Response("Not found", { status: 404 });
  await logPortalEvent(c.ws.id, { listingId: id, portal: "trakheesi", action: "ext_document_sent", ok: true, request: { by: c.user.username, document: kind } });
  return new Response(new Uint8Array(await getObject(c.ws.id, String(m.path))), { headers: { "Content-Type": String(m.mime_type || "application/pdf"), "Cache-Control": "no-store" } });
}
