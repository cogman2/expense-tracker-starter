import { expect, test, type Page } from "@playwright/test";
import { SortOrder, TICKETS_PAGE_SIZE, TicketSortField, TicketStatus } from "core";
import { AGENT, loginAndWaitForHome } from "./auth-helpers";
import { db } from "./db";
import { buildEmail, createTicket, send, uid } from "./inbound-helpers";

// Rendering is component-tested in client/src/TicketDetail.test.tsx (subject,
// customer, date, thread) and client/src/TicketDetailPage.test.tsx (editable
// fields, 404/error states, the back link); this spec keeps what needs the real stack.
const SERVER_URL = "http://localhost:3000";

async function agentCookie(): Promise<string> {
  const res = await fetch(`${SERVER_URL}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: AGENT.email, password: AGENT.password }),
  });
  expect(res.ok).toBe(true);
  return res.headers.get("set-cookie")!.split(";")[0]!;
}

function getTicket(id: string | number, cookie?: string) {
  return fetch(`${SERVER_URL}/api/tickets/${id}`, {
    headers: cookie ? { Cookie: cookie } : {},
  });
}

test.describe("GET /api/tickets/:id", () => {
  test("is 401 when unauthenticated", async () => {
    const res = await getTicket(1);
    expect(res.status).toBe(401);
  });

  for (const id of ["abc", "0"]) {
    test(`rejects id "${id}" with 400 and the schema message`, async () => {
      const res = await getTicket(id, await agentCookie());
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "ticket id must be a whole number of 1 or more" });
    });
  }

  test("is 404 for a well-formed id that does not exist", async () => {
    const res = await getTicket(2147483647, await agentCookie());
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "ticket not found" });
  });

  test("returns the ticket with its messages oldest first, sanitized HTML and no threading fields", async () => {
    const tag = uid();
    const subject = `Detail ${tag}`;
    const first = buildEmail({
      subject,
      from: { email: `detail-${tag}@example.com`, name: `Customer ${tag}` },
      text: `First message ${tag}`,
      html: `<p>First html ${tag}</p>`,
    });
    const { ticketId } = await createTicket(first);
    const { result } = await send(
      {
        subject: `Re: ${subject}`,
        from: first.from,
        text: `Reply message ${tag}`,
        html: `<p>Reply html ${tag}</p>`,
        inReplyTo: `<${first.messageId}>`,
      },
      200,
    );
    expect(result.ticketId).toBe(ticketId);

    const res = await getTicket(ticketId, await agentCookie());
    expect(res.status).toBe(200);
    const { ticket } = (await res.json()) as {
      ticket: {
        id: number;
        subject: string;
        status: string;
        category: string | null;
        createdAt: string;
        customer: { name: string | null; email: string };
        messages: Record<string, unknown>[];
      };
    };

    expect(ticket).toMatchObject({
      id: ticketId,
      subject,
      status: TicketStatus.open,
      customer: { name: `Customer ${tag}`, email: `detail-${tag}@example.com` },
    });
    expect(ticket).toHaveProperty("category");
    expect(Number.isNaN(Date.parse(ticket.createdAt))).toBe(false);

    expect(ticket.messages.map((m) => m.bodyHtml)).toEqual([
      `<p>First html ${tag}</p>`,
      `<p>Reply html ${tag}</p>`,
    ]);
    expect(ticket.messages.map((m) => m.bodyText)).toEqual([
      `First message ${tag}`,
      `Reply message ${tag}`,
    ]);
    for (const m of ticket.messages) {
      expect(Object.keys(m).sort()).toEqual(
        ["bodyHtml", "bodyText", "fromEmail", "fromName", "id", "receivedAt", "subject"].sort(),
      );
      for (const key of ["messageId", "inReplyTo", "references"]) {
        expect(m).not.toHaveProperty(key);
      }
    }
    expect(Date.parse(String(ticket.messages[0]!.receivedAt))).toBeLessThanOrEqual(
      Date.parse(String(ticket.messages[1]!.receivedAt)),
    );
  });
});

test.describe("Ticket detail page (agent)", () => {
  test("clicking a ticket's subject on the list opens its detail page", async ({ page }) => {
    const tag = uid();
    const subject = `Open ${tag}`;
    const text = `Body for ${tag}`;
    const { ticketId } = await createTicket({ subject, text });

    // Oldest id first, the ticket's page is fixed: ids never change and no spec
    // deletes tickets, so parallel specs only add tickets after it.
    const before = await db.ticket.count({ where: { id: { lt: ticketId } } });
    const listPage = Math.floor(before / TICKETS_PAGE_SIZE) + 1;

    await loginAndWaitForHome(page, AGENT.email, AGENT.password);
    await page.goto(
      `/tickets?sort=${TicketSortField.id}&order=${SortOrder.asc}&page=${listPage}`,
    );
    await page.getByRole("link", { name: subject }).click();

    await expect(page).toHaveURL(`/tickets/${ticketId}`);
    await expect(page.getByRole("heading", { level: 1, name: subject })).toBeVisible();
    await expect(page.getByText(text)).toBeVisible();
  });

  // The happy-dom component tests cannot exercise DOMPurify, so these are the
  // real-browser proof that an email's HTML renders safely.
  test.describe("HTML email bodies", () => {
    async function openTicket(page: Page, ticketId: number) {
      await loginAndWaitForHome(page, AGENT.email, AGENT.password);
      await page.goto(`/tickets/${ticketId}`);
      await expect(page.getByRole("heading", { level: 2, name: "Messages" })).toBeVisible();
      return page.getByRole("list", { name: "Messages" }).getByRole("listitem");
    }

    /** Overwrites the stored bodyHtml, as for a row saved before ingest sanitized. */
    async function storeRawHtml(ticketId: number, bodyHtml: string) {
      const { count } = await db.message.updateMany({ where: { ticketId }, data: { bodyHtml } });
      expect(count).toBe(1);
    }

    test("an email cannot cover the page, even with the app's own classes and inline styles", async ({
      page,
    }) => {
      const tag = uid();
      const { ticketId } = await createTicket({ subject: `Overlay ${tag}`, html: `<p>seed</p>` });
      // Raw, as for a row stored before ingest sanitized: the client's own layer
      // (and the contained box) must hold.
      await storeRawHtml(
        ticketId,
        `<div class="fixed inset-0 z-50 bg-background" style="position:fixed;inset:0;z-index:9999;background:white">` +
          `Your session has expired ${tag} <a href="https://evil.test/login">sign in again</a></div>`,
      );
      const [message] = await openTicket(page, ticketId).then((items) => items.all());
      await expect(message!).toContainText(`Your session has expired ${tag}`);

      // The ticket's own heading is still what sits on top at its position.
      const heading = page.getByRole("heading", { level: 1, name: `Overlay ${tag}` });
      await expect(heading).toBeVisible();
      const box = (await heading.boundingBox())!;
      const onTop = await page.evaluate(
        ([x, y]) => document.elementFromPoint(x!, y!)?.closest("h1")?.textContent ?? null,
        [box.x + box.width / 2, box.y + box.height / 2],
      );
      expect(onTop).toBe(`Overlay ${tag}`);
      const fake = message!.getByText(`Your session has expired ${tag}`);
      for (const attr of ["class", "style", "id"]) await expect(fake).not.toHaveAttribute(attr);
    });

    test("renders formatting and links, with safe link attributes, instead of the plain text", async ({
      page,
    }) => {
      const tag = uid();
      const { ticketId } = await createTicket({
        text: `plain-only-${tag}`,
        html: `<p>Hi <b>bold-${tag}</b></p><a href="https://example.com/help">help-${tag}</a>`,
      });

      const message = (await openTicket(page, ticketId)).first();

      await expect(message.locator("b")).toHaveText(`bold-${tag}`);
      const link = message.getByRole("link", { name: `help-${tag}` });
      await expect(link).toHaveAttribute("href", "https://example.com/help");
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(link).toHaveAttribute("rel", "noopener noreferrer");
      await expect(page.getByText(`plain-only-${tag}`)).toHaveCount(0);
    });

    test("neutralises hostile HTML stored before ingest sanitized (client layer)", async ({
      page,
    }) => {
      const tag = uid();
      const { ticketId } = await createTicket({ text: `plain-${tag}`, html: `<p>seed</p>` });
      await storeRawHtml(
        ticketId,
        `<p>safe-${tag}</p>` +
          `<img src=x onerror="alert('img')">` +
          `<script>alert('script')</script>` +
          `<a href="javascript:alert('link')">js-link-${tag}</a>` +
          `<span onclick="alert('click')">click-${tag}</span>`,
      );

      const dialogs: string[] = [];
      page.on("dialog", (dialog) => {
        dialogs.push(dialog.message());
        void dialog.dismiss();
      });

      const message = (await openTicket(page, ticketId)).first();

      await expect(message.getByText(`safe-${tag}`)).toBeVisible();
      await expect(message.getByText(`click-${tag}`)).toBeVisible();
      await expect(message.getByText(`js-link-${tag}`)).toBeVisible();
      await expect(message.locator("script, img, [onerror], [onclick]")).toHaveCount(0);
      // Without an href it is no longer a link, so find it by text.
      await expect(message.getByText(`js-link-${tag}`)).not.toHaveAttribute("href", /.+/);
      await message.getByText(`click-${tag}`).click();
      expect(dialogs).toEqual([]);
    });

    test("opening a ticket never fetches a remote URL from the email (client layer)", async ({
      page,
    }) => {
      const tag = uid().toLowerCase();
      const host = (vector: string) => `https://track-${tag}-${vector}.test/p.gif`;
      const { ticketId } = await createTicket({ subject: `Tracking ${tag}`, html: `<p>seed</p>` });
      await storeRawHtml(
        ticketId,
        `<p>safe-${tag}</p>` +
          `<img src="${host("img")}">` +
          `<video poster="${host("poster")}"><source src="${host("vsource")}"></video>` +
          `<audio src="${host("audio")}"></audio>` +
          `<picture><source srcset="${host("srcset")}"><img src="${host("fallback")}"></picture>` +
          `<table background="${host("table")}"><tr><td background="${host("td")}">cell-${tag}</td></tr></table>` +
          `<a href="https://example.com/ping" ping="${host("ping")}">ping-${tag}</a>` +
          `<input type="image" src="${host("input")}">` +
          `<p style="background:url(${host("css")})">styled-${tag}</p>`,
      );

      // Record before navigating, so nothing the page fetches can be missed.
      const requested: string[] = [];
      page.on("request", (request) => requested.push(request.url()));

      const message = (await openTicket(page, ticketId)).first();
      await expect(message.getByText(`safe-${tag}`)).toBeVisible();
      await expect(message.getByText(`styled-${tag}`)).toBeVisible();
      await expect(message.getByText(`cell-${tag}`)).toBeVisible();
      // Give any lazy loads a chance to fire.
      await page.waitForLoadState("networkidle");

      expect(requested.filter((url) => url.includes(`track-${tag}`))).toEqual([]);
      await expect(
        message.locator("img, video, audio, source, picture, track, input"),
      ).toHaveCount(0);
      await expect(message.locator("[background], [poster], [srcset], [ping], [style]")).toHaveCount(0);
      await expect(message.getByRole("link", { name: `ping-${tag}` })).not.toHaveAttribute("ping");
    });
  });
});
