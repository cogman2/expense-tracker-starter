import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { comesBefore } from "./testUtils";
import { Detail, TicketDetail } from "./TicketDetail";

type Basics = ComponentProps<typeof TicketDetail>["ticket"];

const basics = (overrides: Partial<Basics> = {}): Basics => ({
  subject: "Can't log in",
  createdAt: "2026-10-01T12:00:00.000Z",
  customer: { name: "Jane Doe", email: "jane@example.com" },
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
  ...overrides,
});

afterEach(cleanup);

/** The value shown under a `<dt>` label. */
const detailValue = (label: string) => screen.getByText(label).nextElementSibling;

describe("TicketDetail", () => {
  test("shows the subject, the customer by name and address, and the created date", () => {
    render(<TicketDetail ticket={basics()} />);

    expect(screen.getByRole("heading", { level: 1, name: "Can't log in" })).toBeInTheDocument();
    expect(detailValue("Customer")).toHaveTextContent("Jane Doejane@example.com");
    expect(detailValue("Created")).toHaveTextContent(
      new Date("2026-10-01T12:00:00.000Z").toLocaleDateString(),
    );
  });

  test("lists the entries it is given in the same details list, ahead of the customer", () => {
    render(
      <TicketDetail ticket={basics()}>
        <Detail label="Ticket #">#42</Detail>
      </TicketDetail>,
    );

    const ticketNumber = screen.getByText("#42");
    const customer = screen.getByText("Customer");
    expect(ticketNumber.closest("dl")).toBe(customer.closest("dl"));
    expect(comesBefore(ticketNumber, customer)).toBe(true);
  });

  test("shows only the address for a customer without a name", () => {
    render(<TicketDetail ticket={basics({ customer: { name: null, email: "anon@example.com" } })} />);

    expect(detailValue("Customer")).toHaveTextContent(/^anon@example\.com$/);
  });

  test("shows the thread oldest first, by name or by address", () => {
    render(<TicketDetail ticket={basics()} />);

    const messages = within(screen.getByRole("list", { name: "Messages" })).getAllByRole(
      "listitem",
    );
    expect(messages).toHaveLength(2);
    expect(messages[0]).toHaveTextContent("Jane Doe <jane@example.com>");
    expect(messages[0]).toHaveTextContent("I can't log in.");
    expect(messages[1]).toHaveTextContent("jane@example.com");
    expect(messages[1]).not.toHaveTextContent("Jane Doe");
    expect(messages[1]).toHaveTextContent("Still broken.");
  });

  describe("an email with an HTML part", () => {
    const withHtml = (bodyHtml: string | null) =>
      basics({
        messages: [
          {
            id: "m1",
            fromEmail: "jane@example.com",
            fromName: "Jane Doe",
            subject: "Can't log in",
            bodyText: "plain fallback",
            bodyHtml,
            receivedAt: "2026-10-01T12:00:00.000Z",
          },
        ],
      });
    const message = () =>
      within(screen.getByRole("list", { name: "Messages" })).getByRole("listitem");

    test("shows the formatted HTML instead of the plain text", () => {
      render(<TicketDetail ticket={withHtml("<p>Hi <b>there</b></p>")} />);

      expect(message().querySelector("b")).toHaveTextContent("there");
      expect(message()).not.toHaveTextContent("plain fallback");
    });

    // What the sanitizer removes is pinned in lib/sanitize-html.test.ts (on
    // jsdom: DOMPurify doesn't sanitize under happy-dom) and in the e2e spec;
    // these only check the wiring.
    test.each([
      ["no HTML part", null],
      ["an HTML part with nothing visible", "  \n "],
    ])("falls back to the plain text for %s", (_name, bodyHtml) => {
      render(<TicketDetail ticket={withHtml(bodyHtml)} />);

      expect(message()).toHaveTextContent("plain fallback");
    });
  });

  test("says when the ticket has no messages", () => {
    render(<TicketDetail ticket={basics({ messages: [] })} />);

    expect(screen.getByText("No messages.")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Messages" })).not.toBeInTheDocument();
  });
});
