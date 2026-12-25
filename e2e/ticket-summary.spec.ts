import { expect, test } from "@playwright/test";
import type { TicketSummaryResponse } from "core";
import { SERVER_URL, agentCookie, getReplies, postReply } from "./api-helpers";
import { AGENT, loginAndWaitForHome } from "./auth-helpers";
import { createTicket } from "./inbound-helpers";
import { FAKE_MODEL_FAIL_MARKER, SUMMARY_PREFIX } from "./openai-env";

// POST /api/tickets/:id/summary against the real stack, with the model replaced by
// e2e/fake-openai.ts (which answers with the number of customer and agent entries
// it was sent). Button states, errors and replacement are covered by
// client/src/TicketDetailPage.test.tsx; the rate limit by server/src/rate-limit.test.ts.
// Each user is limited to 20 summaries a minute and specs run in parallel, so keep
// the calls per user low (agent: 6 from the API tests, 2 from the browser flow).

const summaryText = (customer: number, agent: number) =>
  `${SUMMARY_PREFIX}${customer} customer and ${agent} agent entries`;

function postSummary(id: string | number, cookie?: string) {
  return fetch(`${SERVER_URL}/api/tickets/${id}/summary`, {
    method: "POST",
    headers: cookie ? { Cookie: cookie } : {},
  });
}

test.describe("POST /api/tickets/:id/summary", () => {
  test("is 401 when unauthenticated", async () => {
    const { ticketId } = await createTicket();
    const res = await postSummary(ticketId);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  test("rejects a malformed ticket id with 400", async () => {
    const res = await postSummary("abc", await agentCookie());
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "ticket id must be a whole number of 1 or more" });
  });

  test("is 404 for an unknown ticket", async () => {
    const res = await postSummary(2147483647, await agentCookie());
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "ticket not found" });
  });

  test("summarizes the whole conversation, replies included, and stores nothing", async () => {
    const cookie = await agentCookie();
    const { ticketId } = await createTicket();

    const first = await postSummary(ticketId, cookie);
    expect(first.status).toBe(200);
    // The per-user limiter is mounted on this route (its rules are unit-tested in
    // server/src/rate-limit.test.ts): it marks every answer it lets through.
    expect(first.headers.get("ratelimit-policy")).toContain("20");
    expect((await first.json()) as TicketSummaryResponse).toEqual({ summary: summaryText(1, 0) });

    const reply = await postReply(ticketId, { body: "We are looking into it." }, cookie);
    expect(reply.status).toBe(201);

    // Regenerated, not cached: the staff reply is now part of the conversation.
    const second = await postSummary(ticketId, cookie);
    expect(second.status).toBe(200);
    expect((await second.json()) as TicketSummaryResponse).toEqual({ summary: summaryText(1, 1) });

    const replies = await getReplies(ticketId, cookie);
    expect(replies.map((r) => r.body)).toEqual(["We are looking into it."]);
  });

  test("is 502 when the model fails", async () => {
    const cookie = await agentCookie();
    const { ticketId } = await createTicket({ text: `Broken ${FAKE_MODEL_FAIL_MARKER}` });
    const res = await postSummary(ticketId, cookie);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "could not summarize the ticket, try again" });
    expect(await getReplies(ticketId, cookie)).toEqual([]);
  });
});

test.describe("summarizing from the ticket page", () => {
  test("an agent summarizes a ticket, replies, and summarizes again", async ({ page }) => {
    const { ticketId } = await createTicket();

    await loginAndWaitForHome(page, AGENT.email, AGENT.password);
    await page.goto(`/tickets/${ticketId}`);

    const summary = page.getByRole("region", { name: "Summary" });
    await expect(summary).toHaveCount(0);
    await page.getByRole("button", { name: "Summarize" }).click();
    await expect(summary).toContainText(summaryText(1, 0));

    const reply = `Looking into it ${ticketId}`;
    await page.getByRole("textbox", { name: "Reply" }).fill(reply);
    await page.getByRole("button", { name: "Send reply" }).click();
    await expect(page.getByRole("list", { name: "Replies" }).getByText(reply)).toBeVisible();

    await page.getByRole("button", { name: "Summarize" }).click();
    await expect(summary).toContainText(summaryText(1, 1));
    await expect(summary).not.toContainText(summaryText(1, 0));
  });
});
