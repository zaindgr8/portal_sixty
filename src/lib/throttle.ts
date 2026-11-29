// Keep background work cheap on Vercel: run a task at most once per window per server instance.
// (Vercel bills function time, so "sync on every refresh" quickly adds up across tabs and users.)
const g = globalThis as typeof globalThis & { __throttle?: Map<string, number> };
const last = (g.__throttle ??= new Map());

/** True (and remembers now) if `key` hasn't run in the last `ms`; false means skip it this time. */
export function allow(key: string, ms: number) {
  const t = Date.now();
  if (t - (last.get(key) ?? 0) < ms) return false;
  last.set(key, t);
  return true;
}

/** True on Vercel (serverless): no long-lived connections or timers there. */
export const serverless = Boolean(process.env.VERCEL);
