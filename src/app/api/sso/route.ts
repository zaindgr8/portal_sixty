import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { withSession } from "@/lib/auth/session";
import { hashPassword, sessionUserFor } from "@/lib/auth/users";
import { MODULES, type Role } from "@/lib/auth/modules";
import { q, sb } from "@/lib/supabase";
import { createWorkspace, updateWorkspace, type Workspace } from "@/lib/tenant/workspaces";
import { firstUse, verifyToken, type SsoClaims } from "@/lib/orqad/bridge";

export const dynamic = "force-dynamic";

// Opened from Orqad AI CRM ("Engage" in its sidebar) with a one-minute signed link.
// The CRM company gets its own Engage workspace on first use, linked by its CRM id,
// and each CRM user gets an Engage account with the same email. No second password.

interface UserRow { username: string; display_name: string; role: Role; modules: string[]; active: boolean; platform_admin: boolean; workspace_id: string }
interface WsRow { id: string; name: string; status: string; modules: string[] }

const ROLE: Record<SsoClaims["role"], Role> = { owner: "owner", manager: "admin", agent: "member" };

function fail(req: NextRequest, message: string) {
  const url = new URL("/login", req.url);
  url.searchParams.set("error", message);
  return NextResponse.redirect(url);
}

async function freeUsername(email: string) {
  const base = email.split("@")[0].toLowerCase().replace(/[^a-z0-9._-]+/g, "").slice(0, 24) || "user";
  for (let i = 0; i < 50; i++) {
    const u = i ? `${base}${i + 1}` : base;
    if (!(await sb<unknown[]>(`app_users?username=eq.${q(u)}&select=username`)).length) return u;
  }
  return `${base}${randomBytes(3).toString("hex")}`;
}

export async function GET(req: NextRequest) {
  const c = verifyToken<SsoClaims>(req.nextUrl.searchParams.get("token"), "engage");
  if (!c || !c.email || !c.orgId || !firstUse(c.jti)) return fail(req, "That sign-in link has expired. Open Engage from Orqad AI CRM again.");
  const to = req.nextUrl.searchParams.get("to") ?? "/";
  const next = to.startsWith("/") && !to.startsWith("//") ? to : "/";
  const email = c.email.trim().toLowerCase();

  // 1. The company's workspace, found by its CRM id (created the first time).
  const linked = await sb<WsRow[]>(`workspaces?config->crm->>orgId=eq.${q(c.orgId)}&select=id,name,status,modules&limit=1`);
  let ws: WsRow | Workspace | undefined = linked[0];
  if (!ws) {
    // The company is already approved in Orqad AI CRM, so its Engage workspace starts active.
    const created = await createWorkspace({ name: c.orgName, status: "active", modules: [...MODULES], contactName: c.name, contactEmail: email, approvedBy: "orqad-crm" });
    ws = await updateWorkspace(created.id, { config: { crm: { orgId: c.orgId, url: c.crmUrl } } });
  }
  if (ws.status === "suspended") return fail(req, `${ws.name} is paused. Contact the Orqad AI team.`);

  // 2. The person's account, by email.
  const found = await sb<UserRow[]>(`app_users?email=eq.${q(email)}&select=username,display_name,role,modules,active,platform_admin,workspace_id&limit=1`);
  let user = found[0];
  if (user && user.workspace_id !== ws.id) return fail(req, "This email already has an Engage account in another workspace. Ask the Orqad AI team to link it.");
  if (user && !user.active) return fail(req, "Your Engage account is switched off. Ask your workspace owner.");
  if (!user) {
    const row = {
      workspace_id: ws.id, username: await freeUsername(email), display_name: c.name, email,
      // Signs in through the CRM; this random password is never shown to anyone.
      password_hash: hashPassword(randomBytes(24).toString("base64url")),
      role: ROLE[c.role] ?? "member", modules: ws.modules, active: true,
    };
    await sb("app_users", { method: "POST", body: row });
    user = { ...row, platform_admin: false };
  }

  const session = sessionUserFor(user, ws);
  if (!session.modules.length && !session.platformAdmin) return fail(req, "You don't have WhatsApp or voice access yet. Ask your workspace owner.");
  return withSession(req, NextResponse.redirect(new URL(next, req.url)), session);
}
