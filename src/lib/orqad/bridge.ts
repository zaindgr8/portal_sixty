import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { after } from "next/server";

// Orqad AI Engage <-> Orqad AI CRM. Both apps share ENGAGE_SECRET (32+ characters).
// A token is base64url(JSON) + "." + base64url(HMAC-SHA256), valid for a minute.
// CRM -> Engage: "open Engage signed in" (aud "engage"). Engage -> CRM: "add this lead" (aud "crm").

export interface SsoClaims {
  aud: "engage";
  email: string;
  name: string;
  role: "owner" | "manager" | "agent";
  orgId: string;
  orgName: string;
  crmUrl: string;
  exp: number;
  jti: string;
}

const secret = () => {
  const s = process.env.ENGAGE_SECRET;
  if (!s || s.length < 32) throw new Error("ENGAGE_SECRET must be set (32+ characters) to link Orqad AI CRM");
  return s;
};
export const bridgeConfigured = () => (process.env.ENGAGE_SECRET ?? "").length >= 32;

const mac = (body: string) => createHmac("sha256", secret()).update(body).digest("base64url");

export function signToken(claims: Record<string, unknown>, ttlMs = 60_000) {
  const body = Buffer.from(JSON.stringify({ ...claims, exp: Date.now() + ttlMs })).toString("base64url");
  return `${body}.${mac(body)}`;
}

export function verifyToken<T extends { aud: string; exp: number }>(token: string | null | undefined, aud: T["aud"]): T | null {
  if (!token || !bridgeConfigured()) return null;
  const i = token.lastIndexOf(".");
  if (i < 1) return null;
  const body = token.slice(0, i);
  const a = Buffer.from(token.slice(i + 1));
  const b = Buffer.from(mac(body));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const c = JSON.parse(Buffer.from(body, "base64url").toString()) as T;
    return c.aud === aud && c.exp > Date.now() ? c : null;
  } catch {
    return null;
  }
}

// A sign-in link works once (per server instance; tokens also expire after a minute).
const used = new Map<string, number>();
export function firstUse(jti: string) {
  const now = Date.now();
  for (const [k, t] of used) if (t < now) used.delete(k);
  if (used.has(jti)) return false;
  used.set(jti, now + 120_000);
  return true;
}

export interface CrmLink { orgId: string; url: string }

export interface CrmLead { name: string; phone?: string; email?: string; source: "whatsapp" | "instagram" | "other"; message?: string; externalRef: string }

/** Send new leads to the linked Orqad AI CRM company. Never throws: the inbox and calls must keep working. */
export async function pushLeadsToCrm(link: CrmLink | undefined, leads: CrmLead[]) {
  if (!link?.orgId || !link.url || !leads.length || !bridgeConfigured()) return;
  for (let i = 0; i < leads.length; i += 100) {
    try {
      const token = signToken({ aud: "crm", orgId: link.orgId });
      const r = await fetch(`${link.url.replace(/\/$/, "")}/api/engage/leads`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ leads: leads.slice(i, i + 100) }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!r.ok) console.error("[crm] lead push failed", r.status, (await r.text()).slice(0, 200));
    } catch (e) {
      console.error("[crm] lead push failed", e instanceof Error ? e.message : e);
    }
  }
}

export const pushLeadToCrm = (link: CrmLink | undefined, lead: CrmLead) => pushLeadsToCrm(link, [lead]);

/** Run a push after the response when there is a request, or straight away when there isn't. */
export function later(fn: () => Promise<unknown>) {
  try { after(fn); } catch { void fn(); }
}
