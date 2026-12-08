/**
 * BlastPad region gate (owner, 8 Dec 2026). Buying and selling on a coin's bonding curve, and launching a coin (which
 * opens a curve market), are refused for visitors in the UK and for visitors whose country can't be told. Fail closed:
 * no country counts as UK. Enforced on the server (api/launch/trade prepare + sign, api/launch/new prepare); the
 * /launch pages only hide the controls to match.
 *
 * Not gated: anything already in flight (a trade's commit/cancel, a launch's commit: the user's wallet has signed or
 * broadcast, so refusing would strand their money), read-only data, holder reward claims, and playing games with coins
 * people already hold (per-shot payments, coin-op credits, ordnance, OrdLock listings).
 *
 * The country is Vercel's `x-vercel-ip-country` header, set by Vercel's edge from the caller's IP (a client can't
 * supply its own). Pure helpers, no 'server-only', so the tests can load them.
 */

type Env = Record<string, string | undefined>;

/** United Kingdom plus the Crown dependencies (Guernsey, Jersey, Isle of Man), as in bWalletX's region gate. */
export const BLOCKED_COUNTRIES: readonly string[] = ['GB', 'GG', 'JE', 'IM'];

export const REGION_BLOCKED = 'Buying and selling coins isn’t available in your region.';
export const REGION_STATUS = 451;

/** A two-letter country code, upper-cased, or null ('XX' and other junk are no answer). */
export const normaliseCountry = (c: unknown): string | null => {
  if (typeof c !== 'string') return null;
  const n = c.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(n) && n !== 'XX' ? n : null;
};

/**
 * The caller's country, or null. Outside production (next dev) a missing header can be stood in for by
 * LAUNCH_DEV_COUNTRY; production never reads it.
 */
export function countryOf(req: Request, env: Env = process.env): string | null {
  const c = normaliseCountry(req.headers.get('x-vercel-ip-country'));
  if (c) return c;
  return env.NODE_ENV === 'production' ? null : normaliseCountry(env.LAUNCH_DEV_COUNTRY);
}

/** Only a known, non-UK country may trade or launch. */
export const regionAllowed = (country: string | null): boolean => !!country && !BLOCKED_COUNTRIES.includes(country);

/** Steps that start something new. Everything else (commit, cancel) finishes what a wallet already signed. */
export const GATED_TRADE_STEPS: ReadonlySet<string> = new Set(['prepare', 'sign']);
export const GATED_LAUNCH_STEPS: ReadonlySet<string> = new Set(['prepare']);

/** The 451 reply for a gated step from a blocked or unknown region; null when the request may go ahead. */
export function regionRefusal(req: Request, step: unknown, gated: ReadonlySet<string>, env: Env = process.env): Response | null {
  if (typeof step !== 'string' || !gated.has(step)) return null;
  if (regionAllowed(countryOf(req, env))) return null;
  return Response.json({ error: REGION_BLOCKED, region: 'blocked' }, { status: REGION_STATUS, headers: { 'Cache-Control': 'no-store' } });
}
