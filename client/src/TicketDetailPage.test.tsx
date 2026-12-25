import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import {
  REPLY_MAX_LENGTH,
  Role,
  TicketCategory,
  TicketStatus,
  type CreateReplyInput,
  type TicketAssignee,
  type TicketDetail,
  type TicketReply,
  type UpdateTicketInput,
} from "core";
import { renderWithQuery } from "./testRender";
import { authClientMock, comesBefore, createTestQueryClient, setSession } from "./testUtils";
import { fakeHttp, httpCalls, restoreHttp, type FakeResponse } from "./testHttp";
import { SESSION_EXPIRED_MESSAGE } from "./lib/api";
import { loadDraft, replyDraftKey } from "./lib/drafts";

// The reply form reads the signed-in user (its draft is kept per user).
mock.module("./auth-client", authClientMock);
const { TicketDetailPage } = await import("./TicketDetailPage");

// Runs against the real lib/api module; only the network is faked, so these
// specs also cover getTicket's URL.

const detail = (overrides: Partial<TicketDetail> = {}): TicketDetail => ({
  id: 42,
  subject: "Can't log in",
  status: TicketStatus.open,
  category: TicketCategory.technical_question,
  createdAt: "2026-10-01T12:00:00.000Z",
  customer: { name: "Jane Doe", email: "jane@example.com" },
  assignee: null,
  messages: [
    {
      id: "m1",
      fromEmail: "jane@example.com",
      fromName: "Jane Doe",
      subject: "Can't log in",
      bodyText: "Hello,\nI can't log in.",
      bodyHtml: null,
      receivedAt: "2026-10-01T12:00:00.000Z",
    },
    {
      id: "m2",
      fromEmail: "jane@example.com",
      fromName: null,
      subject: "Re: Can't log in",
      bodyText: "Still broken.",
      bodyHtml: null,
      receivedAt: "2026-10-02T09:30:00.000Z",
    },
  ],
  replies: [],
  ...overrides,
});

const ALEX: TicketAssignee = { id: "u1", name: "Alex Admin" };
const SAM: TicketAssignee = { id: "u2", name: "Sam Agent" };

/** What the real server answers a POST of `body` with, as signed-in Sam. */
const replyFrom = (body: CreateReplyInput, id = "r-new"): TicketReply => ({
  id,
  body: body.body.trim(),
  createdAt: "2026-10-03T10:00:00.000Z",
  author: SAM,
});

/** Answers GET /api/tickets/:id. */
let respond: () => FakeResponse;
/** Answers GET /api/tickets/assignees. */
let respondAssignees: () => FakeResponse;
/** Answers PATCH /api/tickets/:id, given the body sent. */
let respondUpdate: (body: UpdateTicketInput) => FakeResponse | Promise<FakeResponse>;
/** Answers POST /api/tickets/:id/replies, given the body sent. */
let respondReply: (body: CreateReplyInput) => FakeResponse | Promise<FakeResponse>;
/** Answers POST /api/tickets/:id/replies/polish, given the body sent. */
let respondPolish: (body: CreateReplyInput) => FakeResponse | Promise<FakeResponse>;
/** Answers POST /api/tickets/:id/summary. */
let respondSummary: () => FakeResponse | Promise<FakeResponse>;

/** What the real server answers a PATCH with: the ticket's editable fields, as saved. */
function saved(body: UpdateTicketInput, ticket: TicketDetail = detail()): FakeResponse {
  const assignee =
    body.assigneeId === undefined
      ? ticket.assignee
      : ([ALEX, SAM].find((a) => a.id === body.assigneeId) ?? null);
  return {
    status: 200,
    data: {
      ticket: {
        id: ticket.id,
        status: body.status ?? ticket.status,
        category: body.category === undefined ? ticket.category : body.category,
        assignee,
      },
    },
  };
}

beforeEach(() => {
  setSession({ user: { id: SAM.id, role: Role.agent, name: SAM.name } });
  respond = () => ({ status: 200, data: { ticket: detail() } });
  respondAssignees = () => ({ status: 200, data: { assignees: [ALEX, SAM] } });
  respondUpdate = (body) => saved(body);
  respondReply = (body) => ({ status: 201, data: { reply: replyFrom(body) } });
  respondPolish = (body) => ({ status: 200, data: { body: `Polished: ${body.body.trim()}` } });
  respondSummary = () => ({ status: 200, data: { summary: "- Jane can't log in." } });
  fakeHttp((config) => {
    if (config.method === "post" && config.url?.endsWith("/summary")) return respondSummary();
    if (config.method === "patch") return respondUpdate(JSON.parse(config.data));
    if (config.method === "post" && config.url?.endsWith("/replies/polish")) {
      return respondPolish(JSON.parse(config.data));
    }
    if (config.method === "post") return respondReply(JSON.parse(config.data));
    if (config.url === "/api/tickets/assignees") return respondAssignees();
    return respond();
  });
});

/** The PATCH bodies sent, in order. */
const patchBodies = () =>
  httpCalls()
    .filter((call) => call.method === "patch")
    .map((call) => [call.url, JSON.parse(call.data)]);

const assigneeSelect = () => screen.findByRole("combobox", { name: "Assignee" });
const statusSelect = () => screen.findByRole("combobox", { name: "Status" });
const categorySelect = () => screen.findByRole("combobox", { name: "Category" });

afterEach(() => {
  cleanup();
  restoreHttp();
  sessionStorage.clear();
});

function renderAt(url = "/tickets/42") {
  return renderWithQuery(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/tickets/:id" element={<TicketDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("TicketDetailPage", () => {
  // The basics (customer, date, thread) are TicketDetail's: see TicketDetail.test.tsx.
  test("requests the ticket in the URL and shows it, with its editable fields", async () => {
    renderAt();

    expect(await screen.findByRole("heading", { name: "Can't log in" })).toBeInTheDocument();
    expect(httpCalls()[0]?.url).toBe("/api/tickets/42");
    expect(screen.getByText("#42")).toBeInTheDocument();
    expect(await statusSelect()).toHaveDisplayValue("Open");
    expect(await categorySelect()).toHaveDisplayValue("Technical Question");
  });

  test("puts the editable fields above the thread, not under its heading", async () => {
    renderAt();

    const messagesHeading = await screen.findByRole("heading", { name: "Messages" });
    for (const field of [await statusSelect(), await categorySelect(), await assigneeSelect()]) {
      expect(comesBefore(field, messagesHeading)).toBe(true);
    }
  });

  test("shows a dash for an uncategorized ticket", async () => {
    respond = () => ({ status: 200, data: { ticket: detail({ category: null }) } });
    renderAt();

    expect(await categorySelect()).toHaveDisplayValue("—");
  });

  test("says the ticket was not found on a 404", async () => {
    respond = () => ({ status: 404, data: { error: "ticket not found" } });
    renderAt();

    expect(await screen.findByText("Ticket not found.")).toBeInTheDocument();
  });

  test("treats a malformed id as not found, without asking the server", async () => {
    renderAt("/tickets/abc");

    expect(await screen.findByText("Ticket not found.")).toBeInTheDocument();
    expect(httpCalls()).toEqual([]);
  });

  test("shows an error when the ticket cannot load", async () => {
    respond = () => ({ status: 400, data: { error: "boom" } });
    renderAt();

    expect(await screen.findByText("Could not load ticket.")).toBeInTheDocument();
  });

  test("links back to the plain list when not opened from it", async () => {
    renderAt();
    // The link renders before the ticket; let the ticket (and its reply form)
    // settle so no update lands after the test ends.
    await screen.findByRole("heading", { name: "Can't log in" });

    expect(await screen.findByRole("link", { name: /back to tickets/i })).toHaveAttribute(
      "href",
      "/tickets",
    );
  });
});

describe("TicketDetailPage assignment", () => {
  test("shows who the ticket is assigned to, or Unassigned", async () => {
    respond = () => ({ status: 200, data: { ticket: detail({ assignee: SAM }) } });
    renderAt();

    expect(await assigneeSelect()).toHaveDisplayValue("Sam Agent");
    const options = within(await assigneeSelect()).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["Unassigned", "Alex Admin", "Sam Agent"]);
  });

  test("picking someone assigns the ticket to them", async () => {
    const user = userEvent.setup();
    // Like the real server, later reads see the assignment: saving refetches.
    let assignee: TicketAssignee | null = null;
    respond = () => ({ status: 200, data: { ticket: detail({ assignee }) } });
    respondUpdate = (body) => {
      assignee = ALEX;
      return saved(body);
    };
    renderAt();

    const select = await assigneeSelect();
    expect(select).toHaveDisplayValue("Unassigned");
    await user.selectOptions(select, "Alex Admin");

    await waitFor(() => expect(select).toHaveDisplayValue("Alex Admin"));
    expect(patchBodies()).toEqual([["/api/tickets/42", { assigneeId: ALEX.id }]]);
    // The staff list is refetched only by invalidating every ["tickets", …] query,
    // the prefix the list's queries live under too — so the list picks it up.
    await waitFor(() => {
      const calls = httpCalls();
      const after = calls.slice(calls.findIndex((call) => call.method === "patch") + 1);
      expect(after.map((call) => call.url)).toEqual(
        expect.arrayContaining(["/api/tickets/42", "/api/tickets/assignees"]),
      );
    });
  });

  test("Unassigned sends null", async () => {
    const user = userEvent.setup();
    respond = () => ({ status: 200, data: { ticket: detail({ assignee: ALEX }) } });
    renderAt();

    await user.selectOptions(await assigneeSelect(), "Unassigned");

    expect(patchBodies()).toEqual([["/api/tickets/42", { assigneeId: null }]]);
  });

  test("shows the server's message when assigning fails, or a fallback without one", async () => {
    const cases: [FakeResponse, string][] = [
      [{ status: 400, data: { error: "assignee must be an active user" } }, "assignee must be an active user"],
      [{ status: 500 }, "Could not assign the ticket."],
    ];
    for (const [failure, message] of cases) {
      const user = userEvent.setup();
      respondUpdate = () => failure;
      renderAt();

      await user.selectOptions(await assigneeSelect(), "Sam Agent");

      expect(await screen.findByRole("alert")).toHaveTextContent(message);
      expect(await assigneeSelect()).toHaveDisplayValue("Unassigned");
      cleanup();
    }
  });

  test("reads as text, or Unassigned, when the staff list cannot load", async () => {
    respondAssignees = () => ({ status: 400, data: { error: "boom" } });
    for (const [assignee, text] of [[SAM, "Sam Agent"], [null, "Unassigned"]] as const) {
      respond = () => ({ status: 200, data: { ticket: detail({ assignee }) } });
      renderAt();

      await screen.findByRole("heading", { name: "Can't log in" });
      expect(await screen.findByText(text)).toBeInTheDocument();
      expect(screen.queryByRole("combobox", { name: "Assignee" })).toBeNull();
      cleanup();
    }
  });

  test("keeps the current assignee selectable when the staff list lacks them", async () => {
    const former: TicketAssignee = { id: "u9", name: "Former Staff" };
    respond = () => ({ status: 200, data: { ticket: detail({ assignee: former }) } });
    renderAt();

    const select = await assigneeSelect();
    expect(select).toHaveDisplayValue("Former Staff");
    const options = within(select).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      "Unassigned",
      "Former Staff",
      "Alex Admin",
      "Sam Agent",
    ]);
  });
});

describe("TicketDetailPage status and category", () => {
  test("offers every status and category by label, with a dash for none", async () => {
    renderAt();

    const statuses = within(await statusSelect()).getAllByRole("option");
    expect(statuses.map((o) => o.textContent)).toEqual(["Open", "Resolved", "Closed"]);
    const categories = within(await categorySelect()).getAllByRole("option");
    expect(categories.map((o) => o.textContent)).toEqual([
      "—",
      "General Question",
      "Technical Question",
      "Refund Request",
    ]);
  });

  test("picking a status saves only the status", async () => {
    const user = userEvent.setup();
    // Like the real server, later reads see the change: saving refetches.
    let status: TicketDetail["status"] = TicketStatus.open;
    respond = () => ({ status: 200, data: { ticket: detail({ status }) } });
    respondUpdate = (body) => {
      status = body.status ?? status;
      return saved(body, detail({ status }));
    };
    renderAt();

    const select = await statusSelect();
    await user.selectOptions(select, "Resolved");

    await waitFor(() => expect(select).toHaveDisplayValue("Resolved"));
    expect(patchBodies()).toEqual([["/api/tickets/42", { status: TicketStatus.resolved }]]);
  });

  test("picking a category saves it, and the dash sends null", async () => {
    const user = userEvent.setup();
    const cases = [
      [null, "Refund Request", TicketCategory.refund_request],
      [TicketCategory.technical_question, "—", null],
    ] as const;
    for (const [current, option, sent] of cases) {
      respond = () => ({ status: 200, data: { ticket: detail({ category: current }) } });
      renderAt();

      await user.selectOptions(await categorySelect(), option);

      expect(patchBodies().at(-1)).toEqual(["/api/tickets/42", { category: sent }]);
      cleanup();
    }
  });

  test("disables only the picker that is saving", async () => {
    const user = userEvent.setup();
    respondUpdate = () => ({ status: 200, pending: true });
    renderAt();

    await user.selectOptions(await statusSelect(), "Closed");

    expect(await statusSelect()).toBeDisabled();
    expect(await categorySelect()).toBeEnabled();
    expect(await assigneeSelect()).toBeEnabled();
  });

  // The server's own message is shown the same way for every picker (see the
  // assignment tests); only the fallbacks differ.
  test("says which field could not be saved when the server gives no message", async () => {
    const cases: [() => Promise<HTMLElement>, string, string][] = [
      [statusSelect, "Closed", "Could not update the status."],
      [categorySelect, "Refund Request", "Could not update the category."],
    ];
    for (const [select, option, message] of cases) {
      const user = userEvent.setup();
      respondUpdate = () => ({ status: 500 });
      renderAt();

      await user.selectOptions(await select(), option);

      expect(await screen.findByRole("alert")).toHaveTextContent(message);
      expect(await select()).not.toHaveDisplayValue(option);
      cleanup();
    }
  });
});

describe("TicketDetailPage concurrent saves", () => {
  test("a late answer doesn't overwrite a field another picker saved since", async () => {
    const user = userEvent.setup();
    // The server's state; the status save commits first but answers last.
    let server = detail();
    let deliverStatus!: () => void;
    // Refetches never land, so only the PATCH answers update the page.
    const first = detail();
    let loaded = false;
    respond = () => {
      if (loaded) return { status: 200, pending: true };
      loaded = true;
      return { status: 200, data: { ticket: first } };
    };
    respondUpdate = (body) => {
      server = { ...server, ...body } as TicketDetail;
      const answer = saved({}, server); // a snapshot as of this commit
      if (body.status === undefined) return answer;
      return new Promise<FakeResponse>((resolve) => (deliverStatus = () => resolve(answer)));
    };
    renderAt();

    await user.selectOptions(await statusSelect(), "Closed");
    await user.selectOptions(await categorySelect(), "Refund Request");
    await waitFor(async () =>
      expect(await categorySelect()).toHaveDisplayValue("Refund Request"),
    );
    deliverStatus();

    await waitFor(async () => expect(await statusSelect()).toHaveDisplayValue("Closed"));
    expect(await categorySelect()).toHaveDisplayValue("Refund Request");
  });

  test("keeps showing the ticket when the refetch after a save fails", async () => {
    const user = userEvent.setup();
    let loaded = false;
    respond = () => {
      if (loaded) return { status: 400, data: { error: "boom" } };
      loaded = true;
      return { status: 200, data: { ticket: detail() } };
    };
    renderAt();

    await user.selectOptions(await statusSelect(), "Resolved");

    await waitFor(() => expect(httpCalls().filter((c) => c.method === "get").length).toBeGreaterThan(2));
    expect(await statusSelect()).toHaveDisplayValue("Resolved");
    expect(screen.queryByText("Could not load ticket.")).toBeNull();
  });

  test("says the ticket was not found when a refetch after a save gets a 404", async () => {
    const user = userEvent.setup();
    let loaded = false;
    respond = () => {
      if (loaded) return { status: 404, data: { error: "ticket not found" } };
      loaded = true;
      return { status: 200, data: { ticket: detail() } };
    };
    renderAt();

    await user.selectOptions(await statusSelect(), "Resolved");

    // Gone wins over the copy already on screen.
    expect(await screen.findByText("Ticket not found.")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Status" })).toBeNull();
  });
});

describe("TicketDetailPage replies", () => {
  const OLDER: TicketReply = {
    id: "r1",
    body: "Hi Jane,\nTry resetting your password.",
    createdAt: "2026-10-01T13:00:00.000Z",
    author: ALEX,
  };
  const NEWER: TicketReply = {
    id: "r2",
    body: "Any luck?",
    createdAt: "2026-10-02T10:00:00.000Z",
    author: SAM,
  };

  const repliesList = () => screen.findByRole("list", { name: "Replies" });
  const replyBox = () => screen.findByRole("textbox", { name: "Reply" });
  const sendButton = () => screen.findByRole("button", { name: "Send reply" });
  const postCalls = () => httpCalls().filter((call) => call.method === "post");

  // How a reply reads is ReplyThread's: see ReplyThread.test.tsx.
  test("puts the replies after the messages and before the reply box", async () => {
    respond = () => ({ status: 200, data: { ticket: detail({ replies: [OLDER, NEWER] }) } });
    renderAt();

    const messages = await screen.findByRole("list", { name: "Messages" });
    const replies = await repliesList();
    expect(comesBefore(messages, replies)).toBe(true);
    expect(comesBefore(replies, await replyBox())).toBe(true);
    expect(within(replies).getAllByRole("listitem")).toHaveLength(2);
  });

  test("refuses a blank reply without asking the server", async () => {
    const user = userEvent.setup();
    renderAt();

    await user.type(await replyBox(), "   ");
    await user.click(await sendButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("reply body is required");
    // Screen readers announce the box as invalid and read the message with it.
    expect(await replyBox()).toHaveAttribute("aria-invalid", "true");
    expect(await replyBox()).toHaveAccessibleDescription("reply body is required");
    expect(postCalls()).toEqual([]);
  });

  test("keeps all of a paste over the limit and says it is too long", async () => {
    const user = userEvent.setup();
    renderAt();

    // A maxLength would silently drop the overflow; the text must stay whole.
    const tooLong = "a".repeat(REPLY_MAX_LENGTH + 50);
    await user.click(await replyBox());
    await user.paste(tooLong);
    expect(await replyBox()).toHaveValue(tooLong);
    await user.click(await sendButton());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "reply body must be 10000 characters or fewer",
    );
    expect(postCalls()).toEqual([]);
  });

  test("two submits in the same tick post the reply once", async () => {
    const user = userEvent.setup();
    renderAt();

    await user.type(await replyBox(), "Just once.");
    // Both fire before React re-renders, so the disabled button can't stop the second.
    const form = (await replyBox()).closest("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);

    await waitFor(async () => expect(await replyBox()).toHaveValue(""));
    expect(postCalls()).toHaveLength(1);
  });

  test("sending posts the trimmed body, lists the saved reply at once and clears the box", async () => {
    const user = userEvent.setup();
    // The refetch after posting never lands, so the reply listed is the one the
    // form wrote into the cache from the POST's answer.
    let loaded = false;
    respond = () => {
      if (loaded) return { status: 200, pending: true };
      loaded = true;
      return { status: 200, data: { ticket: detail() } };
    };
    renderAt();

    await user.type(await replyBox(), "  Fixed it for you.  ");
    await user.click(await sendButton());

    const replyItems = within(await repliesList()).getAllByRole("listitem");
    expect(replyItems).toHaveLength(1);
    expect(replyItems[0]).toHaveTextContent("Sam Agent");
    expect(replyItems[0]).toHaveTextContent("Fixed it for you.");
    expect(postCalls().map((call) => [call.url, JSON.parse(call.data)])).toEqual([
      ["/api/tickets/42/replies", { body: "Fixed it for you." }],
    ]);
    await waitFor(async () => expect(await replyBox()).toHaveValue(""));
  });

  test("after sending, the thread refetches and picks up others' replies too", async () => {
    const user = userEvent.setup();
    // Sam's reply lands; meanwhile Alex replied too. Only a refetch brings Alex's in.
    let replies: TicketReply[] = [];
    respond = () => ({ status: 200, data: { ticket: detail({ replies }) } });
    respondReply = (body) => {
      const mine = replyFrom(body);
      replies = [OLDER, mine];
      return { status: 201, data: { reply: mine } };
    };
    renderAt();

    await user.type(await replyBox(), "Fixed it for you.");
    await user.click(await sendButton());

    await waitFor(async () =>
      expect(
        within(await repliesList())
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual([
        expect.stringContaining("Try resetting your password."),
        expect.stringContaining("Fixed it for you."),
      ]),
    );
  });

  test("disables sending while the reply is in flight", async () => {
    const user = userEvent.setup();
    respondReply = () => ({ status: 201, pending: true });
    renderAt();

    await user.type(await replyBox(), "On it.");
    await user.click(await sendButton());

    expect(await screen.findByRole("button", { name: "Sending…" })).toBeDisabled();
    expect(await replyBox()).toHaveAttribute("readonly");
  });

  test("shows the server's message when sending fails, or a fallback without one, and keeps the text", async () => {
    const user = userEvent.setup();
    respondReply = () => ({ status: 404, data: { error: "ticket not found" } });
    renderAt();

    await user.type(await replyBox(), "Hello?");
    await user.click(await sendButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("ticket not found");
    expect(await replyBox()).toHaveValue("Hello?");

    respondReply = () => ({ status: 500 });
    await user.click(await sendButton());
    await waitFor(async () =>
      expect(await screen.findByRole("alert")).toHaveTextContent("Could not send the reply."),
    );
    expect(await replyBox()).toHaveValue("Hello?");
  });

  test("a send refused because the session ended says so and keeps the text", async () => {
    const user = userEvent.setup();
    respondReply = () => ({ status: 401, data: { error: "unauthorized" } });
    renderAt();

    await user.type(await replyBox(), "A long, careful answer.");
    await user.click(await sendButton());

    expect(await screen.findByRole("alert")).toHaveTextContent(SESSION_EXPIRED_MESSAGE);
    expect(await replyBox()).toHaveValue("A long, careful answer.");
  });

  test("a successful retry clears the error from the failed send", async () => {
    const user = userEvent.setup();
    // Like the real server, later reads include the reply once it's stored.
    let replies: TicketReply[] = [];
    respond = () => ({ status: 200, data: { ticket: detail({ replies }) } });
    let attempts = 0;
    respondReply = (body) => {
      if (++attempts === 1) return { status: 500, data: { error: "database unavailable" } };
      replies = [replyFrom(body)];
      return { status: 201, data: { reply: replies[0] } };
    };
    renderAt();

    await user.type(await replyBox(), "Second time lucky.");
    await user.click(await sendButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("database unavailable");

    await user.click(await sendButton());

    expect(within(await repliesList()).getByRole("listitem")).toHaveTextContent(
      "Second time lucky.",
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(postCalls()).toHaveLength(2);
  });

  test("doesn't list the reply twice when a refetch brought it in first", async () => {
    const user = userEvent.setup();
    // Like the real server, the ticket includes the reply as soon as it's stored,
    // but the POST's own answer is held back until the test releases it.
    let replies: TicketReply[] = [];
    respond = () => ({ status: 200, data: { ticket: detail({ replies }) } });
    let release!: () => void;
    respondReply = (body) => {
      replies = [replyFrom(body)];
      return new Promise<FakeResponse>((resolve) => {
        release = () => resolve({ status: 201, data: { reply: replies[0] } });
      });
    };
    renderAt();

    await user.type(await replyBox(), "Only once, please.");
    await user.click(await sendButton());
    await waitFor(() => expect(postCalls()).toHaveLength(1));
    // Saving the status refetches the ticket, which now has the reply.
    await user.selectOptions(await statusSelect(), TicketStatus.resolved);
    await waitFor(async () =>
      expect(within(await repliesList()).getAllByRole("listitem")).toHaveLength(1),
    );

    // Hold the refetch that follows the send, so what's listed is exactly what
    // the form wrote into the cache — a refetch would hide a duplicate.
    respond = () => ({ status: 200, pending: true });
    release();

    await waitFor(async () => expect(await replyBox()).toHaveValue(""));
    expect(within(await repliesList()).getAllByRole("listitem")).toHaveLength(1);
  });
});

describe("reply drafts", () => {
  const replyBox = () => screen.findByRole("textbox", { name: "Reply" });
  const sendButton = () => screen.findByRole("button", { name: "Send reply" });
  const samsDraft = replyDraftKey(SAM.id, 42);

  test("what is typed is kept, and a fresh page for the same ticket shows it again", async () => {
    const user = userEvent.setup();
    renderAt();
    await user.type(await replyBox(), "Half an answer");
    expect(loadDraft(samsDraft)).toBe("Half an answer");

    // Gone and back, as after a trip to /login.
    cleanup();
    renderAt();
    expect(await replyBox()).toHaveValue("Half an answer");
  });

  test("a sent reply clears the box and the stored draft", async () => {
    const user = userEvent.setup();
    sessionStorage.setItem(samsDraft, "Restored answer");
    renderAt();
    expect(await replyBox()).toHaveValue("Restored answer");

    await user.click(await sendButton());

    await waitFor(async () => expect(await replyBox()).toHaveValue(""));
    expect(loadDraft(samsDraft)).toBe("");
  });

  test("a failed send keeps the box and the stored draft", async () => {
    const user = userEvent.setup();
    respondReply = () => ({ status: 401, data: { error: "unauthorized" } });
    renderAt();
    await user.type(await replyBox(), "Still mine");
    await user.click(await sendButton());

    expect(await screen.findByRole("alert")).toHaveTextContent(SESSION_EXPIRED_MESSAGE);
    expect(await replyBox()).toHaveValue("Still mine");
    expect(loadDraft(samsDraft)).toBe("Still mine");
  });

  test("another user signed in on this tab does not see it", async () => {
    sessionStorage.setItem(samsDraft, "Sam's private answer");
    setSession({ user: { id: ALEX.id, role: Role.admin, name: ALEX.name } });
    renderAt();

    expect(await replyBox()).toHaveValue("");
  });

  test("another ticket does not see it", async () => {
    sessionStorage.setItem(samsDraft, "For ticket 42");
    respond = () => ({ status: 200, data: { ticket: detail({ id: 43 }) } });
    renderAt("/tickets/43");

    expect(await replyBox()).toHaveValue("");
  });
});

describe("TicketDetailPage polish", () => {
  const replyBox = () => screen.findByRole("textbox", { name: "Reply" });
  const polishButton = () => screen.findByRole("button", { name: "Polish" });
  const sendButton = () => screen.findByRole("button", { name: "Send reply" });
  const polishCalls = () =>
    httpCalls()
      .filter((call) => call.url?.endsWith("/replies/polish"))
      .map((call) => [call.url, JSON.parse(call.data)]);
  const replyPosts = () =>
    httpCalls().filter((call) => call.method === "post" && call.url?.endsWith("/replies"));

  test("comes before Send reply", async () => {
    renderAt();
    expect(comesBefore(await polishButton(), await sendButton())).toBe(true);
  });

  test("replaces the draft with the polished text and stores it, without sending", async () => {
    const user = userEvent.setup();
    renderAt();

    await user.type(await replyBox(), "  try reset pw  ");
    await user.click(await polishButton());

    await waitFor(async () => expect(await replyBox()).toHaveValue("Polished: try reset pw"));
    expect(polishCalls()).toEqual([["/api/tickets/42/replies/polish", { body: "try reset pw" }]]);
    expect(loadDraft(replyDraftKey(SAM.id, 42))).toBe("Polished: try reset pw");
    expect(replyPosts()).toEqual([]);
  });

  test("the polished text is what Send reply posts", async () => {
    const user = userEvent.setup();
    renderAt();

    await user.type(await replyBox(), "try reset pw");
    await user.click(await polishButton());
    await waitFor(async () => expect(await replyBox()).toHaveValue("Polished: try reset pw"));
    await user.click(await sendButton());

    await waitFor(() => expect(replyPosts()).toHaveLength(1));
    expect(JSON.parse(replyPosts()[0]!.data)).toEqual({ body: "Polished: try reset pw" });
  });

  test("refuses a blank draft without asking the server", async () => {
    const user = userEvent.setup();
    renderAt();

    await user.click(await polishButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("reply body is required");
    expect(polishCalls()).toEqual([]);
  });

  test("locks the box and both buttons while polishing", async () => {
    const user = userEvent.setup();
    respondPolish = () => ({ status: 200, pending: true });
    renderAt();

    await user.type(await replyBox(), "On it.");
    await user.click(await polishButton());

    expect(await screen.findByRole("button", { name: "Polishing…" })).toBeDisabled();
    expect(await sendButton()).toBeDisabled();
    expect(await replyBox()).toHaveAttribute("readonly");
  });

  test("a failed polish shows the server's message, or a fallback, and keeps the draft", async () => {
    const user = userEvent.setup();
    respondPolish = () => ({ status: 503, data: { error: "reply polishing is not configured" } });
    renderAt();

    await user.type(await replyBox(), "my draft");
    await user.click(await polishButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("reply polishing is not configured");
    expect(await replyBox()).toHaveValue("my draft");

    respondPolish = () => ({ status: 500 });
    await user.click(await polishButton());
    await waitFor(async () =>
      expect(await screen.findByRole("alert")).toHaveTextContent("Could not polish the reply."),
    );
    expect(await replyBox()).toHaveValue("my draft");
    expect(loadDraft(replyDraftKey(SAM.id, 42))).toBe("my draft");
  });

  test("a successful retry clears the error from the failed polish", async () => {
    const user = userEvent.setup();
    respondPolish = () => ({ status: 502, data: { error: "could not polish the reply, try again" } });
    renderAt();

    await user.type(await replyBox(), "draft");
    await user.click(await polishButton());
    expect(await screen.findByRole("alert")).toBeInTheDocument();

    respondPolish = (body) => ({ status: 200, data: { body: `Better ${body.body}` } });
    await user.click(await polishButton());
    await waitFor(async () => expect(await replyBox()).toHaveValue("Better draft"));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("TicketDetailPage summary", () => {
  const summarizeButton = () => screen.findByRole("button", { name: "Summarize" });
  const summary = () => screen.findByRole("region", { name: "Summary" });
  const summaryCalls = () =>
    httpCalls()
      .filter((call) => call.url?.endsWith("/summary"))
      .map((call) => [call.method, call.url]);

  test("sits below the messages and above the replies, with the sparkles icon", async () => {
    renderAt();
    const button = await summarizeButton();
    const messages = await screen.findByRole("list", { name: "Messages" });
    const repliesHeading = await screen.findByRole("heading", { name: "Replies" });

    expect(comesBefore(messages, button)).toBe(true);
    expect(comesBefore(button, repliesHeading)).toBe(true);
    expect(button.querySelector("svg.lucide-sparkles")).not.toBeNull();
  });

  test("asks for nothing until clicked", async () => {
    renderAt();
    await summarizeButton();
    expect(summaryCalls()).toEqual([]);
    expect(screen.queryByRole("region", { name: "Summary" })).toBeNull();
  });

  test("shows the summary for this ticket when clicked", async () => {
    const user = userEvent.setup();
    renderAt();

    await user.click(await summarizeButton());

    expect(await summary()).toHaveTextContent("- Jane can't log in.");
    expect(summaryCalls()).toEqual([["post", "/api/tickets/42/summary"]]);
  });

  test("every click generates a new summary, which replaces the last", async () => {
    const user = userEvent.setup();
    let n = 0;
    respondSummary = () => ({ status: 200, data: { summary: `- Summary number ${++n}.` } });
    renderAt();

    await user.click(await summarizeButton());
    expect(await summary()).toHaveTextContent("- Summary number 1.");
    await user.click(await summarizeButton());

    await waitFor(async () => expect(await summary()).toHaveTextContent("- Summary number 2."));
    expect(await summary()).not.toHaveTextContent("number 1");
    expect(summaryCalls()).toHaveLength(2);
  });

  test("is disabled while summarizing, and keeps the last summary on screen, marked busy", async () => {
    const user = userEvent.setup();
    renderAt();
    await user.click(await summarizeButton());
    expect(await summary()).toHaveTextContent("- Jane can't log in.");

    respondSummary = () => ({ status: 200, pending: true });
    await user.click(await summarizeButton());

    expect(await screen.findByRole("button", { name: "Summarizing…" })).toBeDisabled();
    expect(await summary()).toHaveAttribute("aria-busy", "true");
    expect(await summary()).toHaveTextContent("- Jane can't log in.");
  });

  test("a failed summary shows the server's message, or a fallback", async () => {
    const user = userEvent.setup();
    respondSummary = () => ({ status: 503, data: { error: "ticket summaries are not configured" } });
    renderAt();

    await user.click(await summarizeButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("ticket summaries are not configured");

    respondSummary = () => ({ status: 500 });
    await user.click(await summarizeButton());
    await waitFor(async () =>
      expect(await screen.findByRole("alert")).toHaveTextContent("Could not summarize the ticket."),
    );
    expect(screen.queryByRole("region", { name: "Summary" })).toBeNull();
  });

  // The case the page's key={ticket.id} exists for: a ticket already in the cache
  // shows at once, with no loading state to unmount the old summary.
  test("another ticket starts with no summary, even one already loaded", async () => {
    const user = userEvent.setup();
    // Keeps a visited ticket cached, as the app's client does (the test default drops it at once).
    const cachingClient = createTestQueryClient();
    cachingClient.setDefaultOptions({ queries: { retry: false, staleTime: 0, gcTime: Infinity } });
    fakeHttp((config) => {
      if (config.method === "post" && config.url?.endsWith("/summary")) return respondSummary();
      if (config.url === "/api/tickets/assignees") return respondAssignees();
      const id = Number(/\/api\/tickets\/(\d+)$/.exec(config.url ?? "")?.[1]);
      return { status: 200, data: { ticket: detail({ id, subject: `Ticket ${id}` }) } };
    });
    renderWithQuery(
      <MemoryRouter initialEntries={["/tickets/43"]}>
        <Link to="/tickets/42">Ticket 42 link</Link>
        <Link to="/tickets/43">Ticket 43 link</Link>
        <Routes>
          <Route path="/tickets/:id" element={<TicketDetailPage />} />
        </Routes>
      </MemoryRouter>,
      cachingClient,
    );
    await screen.findByRole("heading", { name: "Ticket 43" });
    await user.click(screen.getByRole("link", { name: "Ticket 42 link" }));
    await screen.findByRole("heading", { name: "Ticket 42" });

    await user.click(await summarizeButton());
    expect(await summary()).toHaveTextContent("- Jane can't log in.");

    await user.click(screen.getByRole("link", { name: "Ticket 43 link" }));
    await screen.findByRole("heading", { name: "Ticket 43" });
    // A boolean, not toBeNull(): Bun 1.3 crashes printing the element on failure.
    const summaryShown = screen.queryByRole("region", { name: "Summary" }) !== null;
    expect(summaryShown, "ticket 42's summary still showing on ticket 43").toBe(false);
  });

  test("clicks in the same instant start only one summary", async () => {
    respondSummary = () => ({ status: 200, pending: true });
    renderAt();
    const button = await summarizeButton();

    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.click(button);

    await screen.findByRole("button", { name: "Summarizing…" });
    expect(summaryCalls()).toHaveLength(1);
  });

  test("a successful retry clears the error", async () => {
    const user = userEvent.setup();
    respondSummary = () => ({ status: 502, data: { error: "could not summarize the ticket, try again" } });
    renderAt();

    await user.click(await summarizeButton());
    expect(await screen.findByRole("alert")).toBeInTheDocument();

    respondSummary = () => ({ status: 200, data: { summary: "- Fixed." } });
    await user.click(await summarizeButton());
    expect(await summary()).toHaveTextContent("- Fixed.");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
