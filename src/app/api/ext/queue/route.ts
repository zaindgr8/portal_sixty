import { q, sb } from "@/lib/supabase";
import { extGuard } from "@/lib/proptech/extension";
import { extJson } from "@/lib/proptech/ext-server";

export const dynamic = "force-dynamic";

// Listings waiting for this agency's extension, and the ones it posted recently.
export async function GET(req: Request) {
  const c = await extGuard(req);
  if (c instanceof Response) return c;
  const ws = q(c.ws.id);
  const rows = await sb<{ listing_id: string; portal: string; status: string; external_id: string | null; last_error: { plain?: string } | null; updated_at: string }[]>(
    `portal_listings?workspace_id=eq.${ws}&portal=in.(propertyfinder,bayut)&external_id=like.ext:*&select=listing_id,portal,status,external_id,last_error,updated_at&order=updated_at.desc&limit=100`,
  );
  const ids = [...new Set(rows.map((r) => r.listing_id))];
  const listings = ids.length
    ? await sb<{ id: string; title_en: string | null; community: string | null; price: number | null; agent_id: string | null }[]>(`listings?workspace_id=eq.${ws}&id=in.(${ids.join(",")})&select=id,title_en,community,price,agent_id`)
    : [];
  const byId = new Map(listings.map((l) => [l.id, l]));
  const item = (r: (typeof rows)[number]) => {
    const l = byId.get(r.listing_id);
    return {
      listingId: r.listing_id, portal: r.portal, status: r.status, title: l?.title_en || "Untitled listing", community: l?.community, price: l?.price,
      agent: l?.agent_id, mine: l?.agent_id === c.user.username, url: r.external_id && r.external_id !== "ext:pending" ? r.external_id.slice(4) : null,
      error: r.last_error?.plain ?? null, updatedAt: r.updated_at,
    };
  };
  // Trakheesi permit applications queued from the listing page.
  const permits = await sb<{ id: string; title_en: string | null; community: string | null; price: number | null; agent_id: string | null; permit_number: string | null; permit_request: { status: string; at?: string } }[]>(
    `listings?workspace_id=eq.${ws}&permit_request=not.is.null&select=id,title_en,community,price,agent_id,permit_number,permit_request&order=updated_at.desc&limit=50`,
  );
  const permitItem = (p: (typeof permits)[number]) => ({
    listingId: p.id, portal: "trakheesi", status: p.permit_request.status, title: p.title_en || "Untitled listing", community: p.community, price: p.price,
    agent: p.agent_id, mine: p.agent_id === c.user.username, url: null, error: null, updatedAt: p.permit_request.at ?? "", permit: p.permit_number,
  });
  return extJson({
    waiting: [...permits.filter((p) => ["waiting", "filled", "submitted"].includes(p.permit_request.status)).map(permitItem), ...rows.filter((r) => r.status === "queued" || r.status === "rejected").map(item)],
    done: [...permits.filter((p) => p.permit_request.status === "issued").slice(0, 10).map(permitItem), ...rows.filter((r) => r.status === "live" || r.status === "submitted").slice(0, 20).map(item)],
  });
}
