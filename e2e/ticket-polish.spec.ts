import { expect, test } from "@playwright/test";
import type { PolishReplyResponse, TicketDetailResponse, TicketReply } from "core";
import { SERVER_URL, agentCookie } from "./api-helpers";
import { AGENT, loginAndWaitForHome } from "./auth-helpers";
import { createTicket } from "./inbound-helpers";
import { POLISHED_PREFIX, POLISH_FAIL_MARKER } from "./openai-env";

// POST /api/tickets/:id/replies/polish against the real stack, with the model
// replaced by e2e/fake-openai.ts. Button states and draft storage are covered by
// client/src/TicketDetailPage.test.tsx; the rate limit by server/src/rate-limit.test.ts.
// Each user is limited to 20 polishes a minute and specs run in parallel, so keep
// the calls per user low (agent: 7, admin: 1).

/**
 * What the server answers for a draft the fake model polished: greeting the
 * customer by first name (createTicket's sender is "Test Customer") and signed
 * by the agent.
 */
const signedByAgent = (text: string) => `Hi Test,\n\n${text}\n\nBest regards,\n${AGENT.name}`;

function postPolish(id: string | number, body: unknown, cookie?: string) {
  return fetch(`${SERVER_URL}/api/tickets/${id}/replies/polish`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });
}

async function getReplies(ticketId: number, cookie: string): Promise<TicketReply[]> {
  const res = await fetch(`${SERVER_URL}/api/tickets/${ticketId}`, { headers: { Cookie: cookie } });
  expect(res.status).toBe(200);
  const { ticket } = (await res.json()) as TicketDetailResponse;
  return ticket.replies;
}

test.describe("POST /api/tickets/:id/replies/polish", () => {
  test("is 401 when unauthenticated", async () => {
    const { ticketId } = await createTicket();
    const res = await postPolish(ticketId, { body: "hello" });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  test("rejects a blank body with 400", async () => {
    const { ticketId } = await createTicket();
    const res = await postPolish(ticketId, { body: "   " }, await agentCookie());
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "reply body is required" });
  });

  test("rejects a malformed ticket id with 400", async () => {
    const res = await postPolish("abc", { body: "hello" }, await agentCookie());
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "ticket id must be a whole number of 1 or more" });
  });

  test("is 404 for an unknown ticket", async () => {
    const res = await postPolish(2147483647, { body: "hello" }, await agentCookie());
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "ticket not found" });
  });

  test("answers with the polished, trimmed draft, greeted and signed, and stores nothing", async () => {
    const cookie = await agentCookie();
    const { ticketId } = await createTicket();
    const res = await postPolish(ticketId, { body: "  pls reset ur password  \n" }, cookie);
    expect(res.status).toBe(200);
    const answer = (await res.json()) as PolishReplyResponse;
    expect(answer).toEqual({ body: signedByAgent(`${POLISHED_PREFIX}pls reset ur password`) });
    expect(await getReplies(ticketId, cookie)).toEqual([]);
  });

  test("is 502 when the model fails", async () => {
    const cookie = await agentCookie();
    const { ticketId } = await createTicket();
    const res = await postPolish(ticketId, { body: `draft ${POLISH_FAIL_MARKER}` }, cookie);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "could not polish the reply, try again" });
    expect(await getReplies(ticketId, cookie)).toEqual([]);
  });
});

test.describe("polishing from the ticket page", () => {
  test("an agent polishes a draft, then sends the polished text as the reply", async ({ page }) => {
    const { ticketId } = await createTicket();
    const draft = `pls reset ur password ${ticketId}`;
    const polished = signedByAgent(`${POLISHED_PREFIX}${draft}`);

    await loginAndWaitForHome(page, AGENT.email, AGENT.password);
    await page.goto(`/tickets/${ticketId}`);

    const box = page.getByRole("textbox", { name: "Reply" });
    const replies = page.getByRole("list", { name: "Replies" });
    await box.fill(draft);
    await page.getByRole("button", { name: "Polish" }).click();
    await expect(box).toHaveValue(polished);
    // Polishing alone sends nothing.
    await expect(replies.getByText(polished)).toHaveCount(0);

    await page.getByRole("button", { name: "Send reply" }).click();
    await expect(replies.getByText(polished)).toBeVisible();

    await page.reload();
    await expect(replies.getByText(polished)).toBeVisible();
  });
  // How a failed polish shows in the page (message, draft kept) is covered by
  // the component tests (client/src/TicketDetailPage.test.tsx); the 502 itself
  // by the API test above.
});
