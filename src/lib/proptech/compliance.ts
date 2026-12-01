// Compliance autopilot: where each listing stands on the Dubai rules, and what needs doing.
//   Form A (signed listing agreement) → apply for the Trakheesi advertising permit → permit issued → live on portals.
// A listing advertised without a valid permit is removed by the portals and fined by DLD, so expiring and
// expired permits (and Form As, which a permit can't outlive) are flagged well before they lapse.
// Pure: used by the API, the daily check and the pages alike.
import { PORTAL_LABEL, type Listing, type Portal, type PortalStatus } from "./types";

/** Warn this many days before a permit or Form A runs out. */
export const WARN_DAYS = 14;
/** Applied this long ago and still no permit: nudge the agent to check Trakheesi. */
export const WAITING_DAYS = 3;

export type Stage = "form_a" | "apply" | "waiting" | "ready" | "live";
export type DocState = "missing" | "unknown" | "valid" | "expiring" | "expired";
export type PermitState = "none" | "applied" | "unknown" | "valid" | "expiring" | "expired";
export interface ComplianceAlert { level: "bad" | "warn"; kind: string; text: string }
/** One line of the "ready to apply for a Trakheesi permit" list. */
export interface ReadyItem { key: string; label: string; ok: boolean; text: string }
/** What the checks need besides the listing (agency papers and what the AI found in the documents). */
export interface Prereq {
  tradeLicence?: { number?: string; expiry?: string } | null;
  brn?: string | null;
  brnExpiry?: string | null;
  hasTitleDeed?: boolean;
  /** Legal fields where the Form A and title deed disagree (from the AI's reading). */
  conflicts?: { field: string; kept: string; other: string }[];
  /** The price written on the Form A, if the AI read one. */
  formAPrice?: number | null;
  /** The AI's notes on the documents (e.g. "unsigned", "expired"). */
  docNotes?: string | null;
}

export interface Compliance {
  stage: Stage;
  /** Everything Trakheesi checks, so an application isn't rejected for a missing or mismatched paper. */
  ready: { ok: boolean; items: ReadyItem[] };
  formA: { state: DocState; number: string | null; expiry: string | null; daysLeft: number | null };
  permit: { state: PermitState; number: string | null; expiry: string | null; daysLeft: number | null; appliedAt: string | null; waitingDays: number | null };
  live: Portal[];
  alerts: ComplianceAlert[];
  /** Highest alert level, for sorting and badges. */
  level: "bad" | "warn" | "ok";
}

export const STAGE_LABEL: Record<Stage, string> = {
  form_a: "Form A needed", apply: "Apply for permit", waiting: "Waiting for permit", ready: "Permit valid", live: "Live",
};

const DAY = 86_400_000;
const dayStart = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());

/** Whole days from today to a YYYY-MM-DD date (negative once it has passed; 0 = expires today). */
export function daysUntil(date: string | null | undefined, today = new Date()): number | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}/.test(date)) return null;
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - dayStart(today)) / DAY);
}

const fmt = (date: string | null) => {
  if (!date) return "";
  const [y, m, d] = date.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
};
const inDays = (n: number) => (n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`);

function expiryState(expiry: string | null, today: Date): { state: "valid" | "expiring" | "expired" | "unknown"; daysLeft: number | null } {
  const daysLeft = daysUntil(expiry, today);
  if (daysLeft === null) return { state: "unknown", daysLeft };
  // A permit or Form A is valid through its expiry date.
  return { state: daysLeft < 0 ? "expired" : daysLeft <= WARN_DAYS ? "expiring" : "valid", daysLeft };
}

type L = Pick<Listing, "permit_number" | "permit_expiry" | "form_a_number" | "form_a_expiry"> & Partial<Pick<Listing, "price">> & { permitAppliedAt?: string | null };

const LEGAL = new Set(["unit_number", "size_sqft", "building", "community", "property_type", "plot_sqft"]);
const FIELD_NAME: Record<string, string> = { unit_number: "unit number", size_sqft: "size", building: "building", community: "community", property_type: "property type", plot_sqft: "plot size" };
const aed = (n: number) => `AED ${Math.round(n).toLocaleString("en-US")}`;

/** The papers Trakheesi asks for and the mistakes that get applications rejected (the DLD checklist). */
export function readyToApply(l: L, formA: { state: DocState }, p: Prereq, today = new Date()): { ok: boolean; items: ReadyItem[] } {
  const items: ReadyItem[] = [];
  const tl = p.tradeLicence ?? {};
  const tlDays = daysUntil(tl.expiry, today);
  items.push(!tl.number
    ? { key: "trade_licence", label: "Valid trade licence", ok: false, text: "Add the agency's trade licence number and expiry in Portal Settings." }
    : tlDays !== null && tlDays < 0
      ? { key: "trade_licence", label: "Valid trade licence", ok: false, text: `The trade licence expired on ${fmt(tl.expiry ?? null)}. Renew it before applying.` }
      : { key: "trade_licence", label: "Valid trade licence", ok: true, text: tlDays === null ? "Add its expiry in Portal Settings so Sixty can warn you." : `Valid until ${fmt(tl.expiry ?? null)}.` });
  const bd = daysUntil(p.brnExpiry, today);
  items.push(!p.brn
    ? { key: "broker_card", label: "Active broker card", ok: false, text: "Add the agent's BRN (broker card number)." }
    : bd !== null && bd < 0
      ? { key: "broker_card", label: "Active broker card", ok: false, text: `The broker card (BRN ${p.brn}) expired on ${fmt(p.brnExpiry ?? null)}. DLD rejects applications with an expired card.` }
      : { key: "broker_card", label: "Active broker card", ok: true, text: bd === null ? `BRN ${p.brn}. Add the card's expiry in Portal Settings so Sixty can warn you.` : `BRN ${p.brn}, valid until ${fmt(p.brnExpiry ?? null)}.` });
  items.push(p.hasTitleDeed
    ? { key: "title_deed", label: "Title deed (or Oqood)", ok: true, text: "Uploaded." }
    : { key: "title_deed", label: "Title deed (or Oqood)", ok: false, text: "Upload the title deed (or the Oqood for off-plan)." });
  const unsigned = /unsigned|not signed|no signature/i.test(p.docNotes ?? "");
  items.push(formA.state === "missing"
    ? { key: "form_a", label: "Signed Form A", ok: false, text: "Upload the Form A signed by the owner." }
    : formA.state === "expired"
      ? { key: "form_a", label: "Signed Form A", ok: false, text: "The Form A has expired. Get a new one signed." }
      : unsigned
        ? { key: "form_a", label: "Signed Form A", ok: false, text: "The AI thinks the Form A isn't signed. Check it, and upload the signed copy." }
        : { key: "form_a", label: "Signed Form A", ok: true, text: formA.state === "unknown" ? "Uploaded. Add its expiry date." : "Uploaded and valid." });
  const clash = (p.conflicts ?? []).filter((c) => LEGAL.has(c.field));
  items.push(clash.length
    ? { key: "documents_match", label: "Documents match", ok: false, text: `The documents disagree on ${clash.map((c) => `${FIELD_NAME[c.field] ?? c.field} (${c.kept} vs ${c.other})`).join(", ")}. Mismatched papers are a common reason for rejection.` }
    : { key: "documents_match", label: "Documents match", ok: true, text: "Form A and title deed agree." });
  const fp = p.formAPrice ?? null, lp = l.price ?? null;
  items.push(fp && lp && Math.abs(lp - fp) / fp > 0.005
    ? { key: "price_matches", label: "Price matches the Form A", ok: false, text: `The listing says ${aed(lp)} but the Form A says ${aed(fp)}. An incorrect price can get the listing removed; use the Form A price or get an updated Form A.` }
    : { key: "price_matches", label: "Price matches the Form A", ok: true, text: fp ? `${aed(fp)}, as on the Form A.` : "No Form A price to compare." });
  return { ok: items.every((i) => i.ok), items };
}

export function complianceFor(l: L, o: { hasFormA: boolean; portals: { portal: Portal; status: PortalStatus }[]; today?: Date; prereq?: Prereq }): Compliance {
  const today = o.today ?? new Date();
  const alerts: ComplianceAlert[] = [];
  const live = o.portals.filter((p) => p.status === "live" || p.status === "submitted").map((p) => p.portal);
  const liveNames = live.map((p) => PORTAL_LABEL[p]).join(" and ");

  // ---- Form A ----
  const fa = expiryState(l.form_a_expiry, today);
  const formAState: DocState = !o.hasFormA && !l.form_a_number ? "missing" : fa.state;
  if (formAState === "missing") alerts.push({ level: "warn", kind: "form_a_missing", text: "No Form A yet. Upload the signed Form A: Trakheesi needs it for the permit." });
  else if (formAState === "unknown") alerts.push({ level: "warn", kind: "form_a_expiry", text: "Form A expiry isn't filled in. Add it so Sixty can warn you before it runs out." });
  else if (formAState === "expired") alerts.push({ level: live.length ? "bad" : "warn", kind: "form_a_expired", text: `Form A expired on ${fmt(l.form_a_expiry)}. Get a new one signed: the permit can't be renewed without it.` });
  else if (formAState === "expiring") alerts.push({ level: "warn", kind: "form_a_expiring", text: `Form A expires ${inDays(fa.daysLeft!)} (${fmt(l.form_a_expiry)}). Arrange a renewal with the owner.` });

  // ---- Permit ----
  const pe = expiryState(l.permit_expiry, today);
  const hasPermit = Boolean(l.permit_number?.trim());
  const waitingDays = !hasPermit && l.permitAppliedAt ? Math.max(0, Math.floor((dayStart(today) - dayStart(new Date(l.permitAppliedAt))) / DAY)) : null;
  const permitState: PermitState = hasPermit ? pe.state : l.permitAppliedAt ? "applied" : "none";
  if (permitState === "expired") {
    alerts.push(live.length
      ? { level: "bad", kind: "permit_expired_live", text: `Permit expired on ${fmt(l.permit_expiry)} but the listing is still on ${liveNames}. Portals remove it and DLD fines apply: renew the permit or take it down now.` }
      : { level: "warn", kind: "permit_expired", text: `Permit expired on ${fmt(l.permit_expiry)}. Renew it on Trakheesi before publishing again.` });
  } else if (permitState === "expiring") {
    alerts.push({ level: live.length ? "bad" : "warn", kind: "permit_expiring", text: `Permit expires ${inDays(pe.daysLeft!)} (${fmt(l.permit_expiry)}). Renew it on Trakheesi${live.length ? ` so the listing stays on ${liveNames}` : ""}.` });
  } else if (permitState === "unknown") {
    alerts.push({ level: "warn", kind: "permit_expiry", text: "Permit expiry isn't filled in. Add it from the permit." });
  } else if (permitState === "applied" && (waitingDays ?? 0) >= WAITING_DAYS) {
    alerts.push({ level: "warn", kind: "permit_waiting", text: `Applied for the permit ${waitingDays} days ago and it isn't in yet. Check its status on Trakheesi.` });
  }
  // A permit can't outlive the Form A it was issued on.
  const pd = daysUntil(l.permit_expiry, today), fd = daysUntil(l.form_a_expiry, today);
  if (hasPermit && pd !== null && fd !== null && pd > fd && fd >= 0) {
    alerts.push({ level: "warn", kind: "permit_after_form_a", text: `The permit runs to ${fmt(l.permit_expiry)} but the Form A ends on ${fmt(l.form_a_expiry)}. Check both dates.` });
  }

  // ---- Stage ----
  const permitOk = hasPermit && (permitState === "valid" || permitState === "expiring");
  const formAOk = formAState === "valid" || formAState === "expiring" || formAState === "unknown";
  const stage: Stage = permitOk ? (live.length ? "live" : "ready") : !formAOk ? "form_a" : permitState === "applied" ? "waiting" : "apply";

  // Agency papers: a lapsed trade licence or broker card stops every new permit.
  const p = o.prereq ?? {};
  const tlDays = daysUntil(p.tradeLicence?.expiry, today), bdDays = daysUntil(p.brnExpiry, today);
  if (tlDays !== null && tlDays < 0) alerts.push({ level: "bad", kind: "trade_licence_expired", text: `The agency's trade licence expired on ${fmt(p.tradeLicence?.expiry ?? null)}. Trakheesi won't issue permits until it's renewed.` });
  else if (tlDays !== null && tlDays <= WARN_DAYS) alerts.push({ level: "warn", kind: "trade_licence_expiring", text: `The agency's trade licence expires ${inDays(tlDays)} (${fmt(p.tradeLicence?.expiry ?? null)}).` });
  if (bdDays !== null && bdDays < 0) alerts.push({ level: "bad", kind: "broker_card_expired", text: `The agent's broker card expired on ${fmt(p.brnExpiry ?? null)}. Renew it before applying for permits.` });
  else if (bdDays !== null && bdDays <= WARN_DAYS) alerts.push({ level: "warn", kind: "broker_card_expiring", text: `The agent's broker card expires ${inDays(bdDays)} (${fmt(p.brnExpiry ?? null)}).` });

  const level = alerts.some((a) => a.level === "bad") ? "bad" : alerts.length ? "warn" : "ok";
  return {
    stage,
    ready: readyToApply(l, { state: formAState }, p, today),
    formA: { state: formAState, number: l.form_a_number ?? null, expiry: l.form_a_expiry ?? null, daysLeft: fa.daysLeft },
    permit: { state: permitState, number: l.permit_number ?? null, expiry: l.permit_expiry ?? null, daysLeft: pe.daysLeft, appliedAt: l.permitAppliedAt ?? null, waitingDays },
    live, alerts, level,
  };
}

/** Sort for the Compliance page: urgent first, then soonest expiry. */
export function byUrgency(a: Compliance, b: Compliance) {
  const rank = { bad: 0, warn: 1, ok: 2 } as const;
  const soon = (c: Compliance) => Math.min(c.permit.daysLeft ?? 9999, c.formA.daysLeft ?? 9999);
  return rank[a.level] - rank[b.level] || soon(a) - soon(b);
}
