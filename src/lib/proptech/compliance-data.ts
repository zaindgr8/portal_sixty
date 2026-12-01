import "server-only";
import type { Prereq } from "./compliance";
import type { PortalConnection } from "./store";
import type { Listing } from "./types";

type Row = Record<string, unknown>;
type Extraction = { fields?: { field?: string; value?: string; source?: string }[]; conflicts?: { field: string; kept: string; other: string }[]; notes?: string } | null;

/** The Form A's own price, from the AI's reading (digits only, "3.2M" and "AED 3,200,000" both work). */
function formAPrice(x: Extraction): number | null {
  const f = x?.fields?.find((v) => v.field === "price" && v.source === "form_a");
  if (!f?.value) return null;
  const s = String(f.value).replace(/,/g, "");
  const n = Number((s.match(/[\d.]+/) ?? [""])[0]);
  if (!n) return null;
  return /\d\s*m\b|million/i.test(s) ? n * 1_000_000 : /\d\s*k\b|thousand/i.test(s) ? n * 1_000 : n;
}

/** Agency papers + what the documents say, for the ready-to-apply checks. */
export function prereqFor(l: Pick<Listing, "agentId" | "agent_brn">, o: { conns: PortalConnection[]; media: Row[]; extraction: Extraction }): Prereq {
  const tradeLicence = o.conns.map((c) => c.defaults.tradeLicence).find((t) => t?.number || t?.expiry) ?? null;
  const agent = o.conns.map((c) => c.defaults.agents?.[l.agentId ?? ""]).find(Boolean) ?? {};
  return {
    tradeLicence,
    brn: l.agent_brn || agent.brn || null,
    brnExpiry: agent.brnExpiry ?? null,
    hasTitleDeed: o.media.some((m) => m.kind === "document" && !m.removed && (m.doc_type === "title_deed" || m.doc_type === "oqood")),
    conflicts: o.extraction?.conflicts ?? [],
    formAPrice: formAPrice(o.extraction),
    docNotes: o.extraction?.notes ?? null,
  };
}
