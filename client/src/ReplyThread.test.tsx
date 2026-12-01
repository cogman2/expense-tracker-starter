import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { TicketReply } from "core";
import { ReplyThread } from "./ReplyThread";

const OLDER: TicketReply = {
  id: "r1",
  body: "Hi Jane,\nTry resetting your password.",
  createdAt: "2026-10-01T13:00:00.000Z",
  author: { id: "u1", name: "Alex Admin" },
};
const NEWER: TicketReply = {
  id: "r2",
  body: "Any luck?",
  createdAt: "2026-10-02T10:00:00.000Z",
  author: { id: "u2", name: "Sam Agent" },
};

afterEach(cleanup);

describe("ReplyThread", () => {
  test("shows the replies oldest first, by author", () => {
    render(<ReplyThread replies={[OLDER, NEWER]} />);

    const replies = within(screen.getByRole("list", { name: "Replies" })).getAllByRole(
      "listitem",
    );
    expect(replies).toHaveLength(2);
    expect(replies[0]).toHaveTextContent("Alex Admin");
    expect(replies[0]).toHaveTextContent("Try resetting your password.");
    expect(replies[1]).toHaveTextContent("Sam Agent");
    expect(replies[1]).toHaveTextContent("Any luck?");
  });

  test("gives each reply its time, machine-readable", () => {
    const { container } = render(<ReplyThread replies={[OLDER, NEWER]} />);

    const times = [...container.querySelectorAll("time")];
    expect(times.map((t) => t.getAttribute("datetime"))).toEqual([
      OLDER.createdAt,
      NEWER.createdAt,
    ]);
    expect(times[0]).toHaveTextContent(new Date(OLDER.createdAt).toLocaleString());
  });

  test("says when there are no replies yet", () => {
    render(<ReplyThread replies={[]} />);

    expect(screen.getByRole("heading", { name: "Replies" })).toBeInTheDocument();
    expect(screen.getByText("No replies yet.")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Replies" })).not.toBeInTheDocument();
  });
});
