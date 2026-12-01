import { guard, handle, json } from "@/lib/proptech/access";
import { byUrgency, complianceFor } from "@/lib/proptech/compliance";
import { prereqFor } from "@/lib/proptech/compliance-data";
import { listConnections } from "@/lib/proptech/store";
import { q, sb } from "@/lib/supabase";
import type { Portal, PortalStatus } from "@/lib/proptech/types";

export const dynamic = "force-dynamic";

type Row = Record<string, unknown>;

// Every listing's Form A → permit → live status, most urgent first.
export const GET = handle(async (req: Request) => {
  const c = await guard(req);
  if (c instanceof Response) return c;
  const ws = `workspace_id=eq.${q(c.ws.id)}`;
  const [rows, portals, docs, inputs, conns] = await Promise.all([
    sb<Row[]>(`listings?${ws}&status=neq.archived&select=id,status,title_en,community,building,agent_id,agent_brn,price,updated_at,permit_number,permit_expiry,permit_applied_at,permit_request,form_a_number,form_a_expiry&order=updated_at.desc&limit=500`),
    sb<{ listing_id: string; portal: Portal; status: PortalStatus }[]>(`portal_listings?${ws}&select=listing_id,portal,status`),
    sb<Row[]>(`listing_media?${ws}&kind=in.(form_a,document)&removed=eq.false&select=listing_id,kind,doc_type,removed`),
    sb<{ listing_id: string; extraction_raw: unknown }[]>(`listing_inputs?${ws}&select=listing_id,extraction_raw`),
    listConnections(c.ws.id),
  ]);
  const hasFormA = new Set(docs.filter((m) => m.kind === "form_a").map((m) => m.listing_id as string));
  const extraction = new Map(inputs.map((i) => [i.listing_id, i.extraction_raw]));
  const items = rows.map((r) => {
    const compliance = complianceFor(
      { permit_number: r.permit_number as string | null, permit_expiry: r.permit_expiry as string | null, form_a_number: r.form_a_number as string | null, form_a_expiry: r.form_a_expiry as string | null, permitAppliedAt: r.permit_applied_at as string | null, price: r.price == null ? null : Number(r.price) },
      {
        hasFormA: hasFormA.has(r.id as string), portals: portals.filter((p) => p.listing_id === r.id),
        prereq: prereqFor({ agentId: (r.agent_id as string) ?? null, agent_brn: (r.agent_brn as string) ?? null }, { conns, media: docs.filter((m) => m.listing_id === r.id), extraction: (extraction.get(r.id as string) as Parameters<typeof prereqFor>[1]["extraction"]) ?? null }),
      },
    );
    return { id: r.id as string, title: (r.title_en as string) || "Untitled listing", place: [r.building, r.community].filter(Boolean).join(", "), status: r.status as string, agentId: (r.agent_id as string) ?? null, updatedAt: r.updated_at as string, compliance };
  });
  items.sort((a, b) => byUrgency(a.compliance, b.compliance));
  const count = (f: (x: (typeof items)[number]) => boolean) => items.filter(f).length;
  return json({
    items,
    summary: {
      urgent: count((x) => x.compliance.level === "bad"),
      expiringSoon: count((x) => x.compliance.alerts.some((a) => a.kind === "permit_expiring" || a.kind === "form_a_expiring")),
      waiting: count((x) => x.compliance.stage === "waiting"),
      toApply: count((x) => x.compliance.stage === "apply"),
      live: count((x) => x.compliance.stage === "live"),
    },
  });
});
