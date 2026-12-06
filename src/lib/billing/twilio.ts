import "server-only";
import twilio from "twilio";
import { twilioCreds, type Workspace } from "../tenant/workspaces";

const DAY = 86_400_000;

export interface TwilioBilling {
  /** Live balance, in the account currency's minor units (cents for USD). */
  balanceMinor: number;
  /** Account currency, e.g. "USD". Balance and usage share it. */
  currency: string;
  /** What the account spent in the last 30 days, minor units. */
  usage30dMinor: number;
  dailyAvgMinor: number;
  /** Whole days the balance lasts at the 30-day average burn, or null when there is no burn. */
  runwayDays: number | null;
  /** Set when Twilio couldn't be reached — the card shows this instead of numbers. */
  error?: string;
}

/**
 * Live Twilio balance + 30-day usage for this workspace, or null when Twilio
 * isn't connected yet. Twilio is prepay: at $0 the account suspends outright,
 * so the balance here is the number that matters. (There is no Twilio API to
 * add funds — top-ups go through the same Ziina wallet as Retell.)
 */
export async function twilioBilling(ws: Workspace): Promise<TwilioBilling | null> {
  const creds = twilioCreds(ws);
  if (!creds) return null;
  try {
    const client = twilio(creds.accountSid, creds.authToken);
    const [balance, usage] = await Promise.all([
      client.api.v2010.accounts(creds.accountSid).balance.fetch(),
      client.usage.records.daily.list({
        category: "totalprice",
        startDate: new Date(Date.now() - 30 * DAY),
        endDate: new Date(),
      }),
    ]);
    const balanceMinor = Math.round(parseFloat(balance.balance || "0") * 100);
    const usage30dMinor = usage.reduce((s, r) => s + Math.round(Number(r.price || 0) * 100), 0);
    const dailyAvgMinor = Math.round(usage30dMinor / 30);
    return {
      balanceMinor,
      currency: balance.currency || "USD",
      usage30dMinor,
      dailyAvgMinor,
      runwayDays: dailyAvgMinor > 0 ? Math.floor(balanceMinor / dailyAvgMinor) : null,
    };
  } catch (e) {
    return {
      balanceMinor: 0,
      currency: "USD",
      usage30dMinor: 0,
      dailyAvgMinor: 0,
      runwayDays: null,
      error: e instanceof Error ? e.message : "Couldn't load Twilio balance",
    };
  }
}
