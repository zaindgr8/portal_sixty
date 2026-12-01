// Guards against the patterns that once used up the whole Vercel plan (see CLAUDE.md, "Keep Vercel light").
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const root = path.join(__dirname, "..", "src");
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}
const all = files(root).map((p) => ({ p: path.relative(root, p), src: readFileSync(p, "utf8") }));
const routes = all.filter((f) => /(^|\/)route\.ts$/.test(f.p));

describe("Vercel budget", () => {
  it("live streams are switched off on Vercel", () => {
    for (const f of all.filter((x) => x.src.includes("text/event-stream"))) {
      expect(f.src, `${f.p} streams without checking serverless`).toMatch(/serverless|process\.env\.VERCEL/);
    }
  });

  it("server timers are skipped on Vercel", () => {
    const server = all.filter((f) => f.p.startsWith("lib/") && /\bsetInterval\(/.test(f.src) && !/['"]use client['"]/.test(f.src) && !f.p.startsWith("lib/whatsapp/client"));
    for (const f of server) expect(f.src, `${f.p} starts a timer without skipping Vercel`).toMatch(/process\.env\.VERCEL/);
  });

  it("only these routes may send stored files through Vercel", () => {
    // Small, user-triggered downloads, upload checks and the extension's photo hand-off.
    const allowed = new Set([
      "app/api/proptech/listings/[id]/bundle/route.ts",
      "app/api/proptech/listings/[id]/photos/route.ts",
      "app/api/proptech/listings/[id]/media/route.ts",
      "app/api/proptech/listings/[id]/duplicate/route.ts",
      "app/api/ext/listings/[id]/photo/[mediaId]/route.ts",
      "app/api/ext/listings/[id]/document/[mediaId]/route.ts",
      "app/api/onboarding/docs/route.ts",
    ]);
    const offenders = routes.filter((f) => /\bgetObject\(/.test(f.src) && !allowed.has(f.p)).map((f) => f.p);
    expect(offenders, "serve these with a signed URL / 302 instead (see CLAUDE.md)").toEqual([]);
  });

  it("no client polling faster than every 3 seconds", () => {
    const fast = all
      .filter((f) => /['"]use client['"]/.test(f.src))
      .flatMap((f) => [...f.src.matchAll(/setInterval\([\s\S]{0,200}?,\s*(\d[\d_]*)\s*\)/g)].map((m) => ({ f: f.p, ms: Number(m[1].replace(/_/g, "")), code: m[0] })))
      // On-screen clocks and recording timers don't call the server.
      .filter((x) => x.ms < 3000 && !/setNow|setSecs|setElapsed|Date\.now\(\)\)/.test(x.code));
    expect(fast.map((x) => `${x.f}: every ${x.ms} ms`)).toEqual([]);
  });
});
