// Pure money helpers for the USD wallet. No server imports — unit-testable.
// All amounts are integer USD cents.

export const TOPUP_MIN_USD = 2;
export const TOPUP_MAX_USD = 5000;

/** Validate a top-up amount from the browser. Returns USD cents, or an error string. */
export function parseTopUpAmount(value: unknown): { cents: number } | { error: string } {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return { error: "Enter an amount in USD." };
  if (amount < TOPUP_MIN_USD || amount > TOPUP_MAX_USD) {
    return { error: `Top up between $${TOPUP_MIN_USD} and $${TOPUP_MAX_USD}.` };
  }
  if (Math.round(amount * 100) !== amount * 100) return { error: "Use at most 2 decimal places." };
  return { cents: Math.round(amount * 100) };
}

/** True when the wallet won't cover about a week of the recent Retell burn rate (or is already negative). */
export function lowBalance(balanceCents: number, spend30dCents: number): boolean {
  if (balanceCents < 0) return true;
  const dailyAvg = spend30dCents / 30;
  return dailyAvg > 0 && balanceCents < dailyAvg * 7;
}
