import { expect, test } from "@playwright/test";
import { SERVER_URL, agentCookie } from "./api-helpers";
import { createTicket } from "./inbound-helpers";

// Every response under /api, Better Auth's included, must say "no-store" so no
// browser or proxy keeps a session-bound answer (server/src/index.ts).

const get = (path: string, cookie?: string) =>
  fetch(`${SERVER_URL}${path}`, { headers: cookie ? { Cookie: cookie } : undefined });

test.describe("Cache-Control on /api", () => {
  test("authenticated ticket list, ticket detail and /api/me are no-store", async () => {
    const cookie = await agentCookie();
    const { ticketId } = await createTicket();

    for (const path of ["/api/tickets", `/api/tickets/${ticketId}`, "/api/me"]) {
      const res = await get(path, cookie);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("cache-control"), path).toBe("no-store");
    }
  });

  test("Better Auth's get-session and sign-in answers are no-store", async () => {
    const cookie = await agentCookie();
    const res = await get("/api/auth/get-session", cookie);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");

    const signIn = await fetch(`${SERVER_URL}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "agent@example.com", password: "wrong-password" }),
    });
    expect(signIn.status).toBe(401);
    expect(signIn.headers.get("cache-control")).toBe("no-store");
  });

  test("an unauthenticated 401 from /api/tickets is no-store too", async () => {
    const res = await get("/api/tickets");
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});
