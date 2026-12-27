import { rateLimit } from "express-rate-limit";

// Rate limiters for the auth surface. Applied everywhere but NODE_ENV=development
// or test (rateLimitsApply, used by index.ts).
// Both key by client IP (which requires `trust proxy` behind a reverse proxy),
// use the in-memory store, and respond with a JSON 429 plus RateLimit-* headers.
//
// Limits are env-overridable so they can be tuned per deployment without a code
// change. Windows are in minutes; a value of 0 falls back to the default.

/** A positive number from the environment, or `fallback` when unset, junk or ≤ 0. */
export function envCount(envVar: string, fallback: number): number {
  const raw = Number(process.env[envVar]);
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

/**
 * Whether the auth rate limiters run. Only NODE_ENV=development or test turns
 * them off (local work and the e2e suite sign in often); anything else,
 * including an unset NODE_ENV, keeps them on.
 */
export function rateLimitsApply(nodeEnv: string | undefined): boolean {
  return nodeEnv !== "development" && nodeEnv !== "test";
}

/** envCount read as minutes and returned in milliseconds, as rateLimit's windowMs wants. */
export function envMinutes(envVar: string, fallbackMinutes: number): number {
  return envCount(envVar, fallbackMinutes) * 60 * 1000;
}

// Strict limiter for the login path — the brute-force target. Only failed
// attempts count (skipSuccessfulRequests), so legitimate users signing in
// normally are never locked out.
export const signInRateLimiter = rateLimit({
  windowMs: envMinutes("AUTH_RATE_LIMIT_SIGNIN_WINDOW_MIN", 15),
  limit: envCount("AUTH_RATE_LIMIT_SIGNIN_MAX", 10),
  skipSuccessfulRequests: true,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "too_many_requests" },
});

// General limiter for the rest of /api/auth/*. Kept generous because the client
// polls /api/auth/get-session, so a tight cap here would throttle real sessions.
export const authRateLimiter = rateLimit({
  windowMs: envMinutes("AUTH_RATE_LIMIT_WINDOW_MIN", 1),
  limit: envCount("AUTH_RATE_LIMIT_MAX", 100),
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "too_many_requests" },
});

/**
 * A per-user limiter for a route that makes a paid model call on every
 * request: 20 a minute by default, overridable with `<envPrefix>_RATE_LIMIT_MAX`
 * and `<envPrefix>_RATE_LIMIT_WINDOW_MIN`. Unlike the auth limiters it runs in
 * every environment, and it keys by the signed-in user, so it must come after
 * requireAuth. Each one counts on its own, so one feature doesn't use up another.
 */
function aiRateLimiter(envPrefix: string, what: string) {
  return rateLimit({
    windowMs: envMinutes(`${envPrefix}_RATE_LIMIT_WINDOW_MIN`, 1),
    limit: envCount(`${envPrefix}_RATE_LIMIT_MAX`, 20),
    keyGenerator: (req) => req.auth!.user.id,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: `too many ${what} requests, wait a minute and try again` },
  });
}

/** POST /api/tickets/:id/replies/polish. */
export const polishRateLimiter = aiRateLimiter("POLISH", "polish");

/** POST /api/tickets/:id/summary. */
export const summarizeRateLimiter = aiRateLimiter("SUMMARIZE", "summary");
