import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express, { type Request } from "express";
import { envCount, envMinutes, polishRateLimiter, rateLimitsApply, summarizeRateLimiter } from "./rate-limit";

// A deployment that forgets NODE_ENV=production must still be rate-limited.
describe("rateLimitsApply", () => {
  test("is off only for development and test", () => {
    expect(rateLimitsApply("development")).toBe(false);
    expect(rateLimitsApply("test")).toBe(false);
  });

  test("is on for production, an unset NODE_ENV, or anything else", () => {
    for (const env of ["production", undefined, "", "staging", "Production"]) {
      expect(rateLimitsApply(env), String(env)).toBe(true);
    }
  });
});

// The limiters only run in production, so a bad override would surface there
// first. These pin how an override is read: a positive number wins, anything
// else falls back to the default rather than disabling or zeroing the limit.
const VAR = "RATE_LIMIT_TEST_SETTING";

afterEach(() => {
  delete process.env[VAR];
});

describe("envCount", () => {
  test("uses the fallback when the variable is unset", () => {
    expect(envCount(VAR, 10)).toBe(10);
  });

  test("uses a positive override, fractions included", () => {
    process.env[VAR] = "25";
    expect(envCount(VAR, 10)).toBe(25);
    process.env[VAR] = "0.5";
    expect(envCount(VAR, 10)).toBe(0.5);
  });

  test("falls back on zero, negatives, junk, an empty string or Infinity", () => {
    for (const value of ["0", "-5", "lots", "", "Infinity", "NaN"]) {
      process.env[VAR] = value;
      expect(envCount(VAR, 10), JSON.stringify(value)).toBe(10);
    }
  });
});

describe("envMinutes", () => {
  // It is envCount in milliseconds, so the fallback rules are envCount's.
  test("returns milliseconds: the fallback, or the override", () => {
    expect(envMinutes(VAR, 15)).toBe(15 * 60 * 1000);
    process.env[VAR] = "2";
    expect(envMinutes(VAR, 15)).toBe(2 * 60 * 1000);
  });
});

// The per-user AI limiters, each mounted on a bare app behind a stand-in for
// requireAuth that signs the caller in as the user named in the X-User header.
const AI_LIMITERS = [
  { name: "polishRateLimiter", limiter: polishRateLimiter, refusal: "too many polish requests, wait a minute and try again" },
  { name: "summarizeRateLimiter", limiter: summarizeRateLimiter, refusal: "too many summary requests, wait a minute and try again" },
];

for (const { name, limiter, refusal } of AI_LIMITERS) {
  describe(name, () => {
    let server: Server;
    let base: string;

    beforeAll(async () => {
      const app = express();
      app.use((req, _res, next) => {
        req.auth = { user: { id: req.get("X-User") } } as unknown as Request["auth"];
        next();
      });
      app.post("/ai", limiter, (_req, res) => {
        res.json({ ok: true });
      });
      server = app.listen(0);
      await once(server, "listening");
      base = `http://localhost:${(server.address() as AddressInfo).port}`;
    });
    afterAll(() => server.close());

    const callAs = (user: string) => fetch(`${base}/ai`, { method: "POST", headers: { "X-User": user } });

    test("allows 20 a minute per user, then answers a JSON 429", async () => {
      for (let i = 0; i < 20; i++) expect((await callAs("u1")).status).toBe(200);

      const refused = await callAs("u1");
      expect(refused.status).toBe(429);
      expect(await refused.json()).toEqual({ error: refusal });
      expect(refused.headers.get("RateLimit-Policy")).toContain("20");
    });

    test("counts each user separately", async () => {
      for (let i = 0; i < 20; i++) await callAs("u2");
      expect((await callAs("u2")).status).toBe(429);
      expect((await callAs("u3")).status).toBe(200);
    });
  });
}
