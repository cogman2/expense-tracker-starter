// What the ticket API answers with. Plain types, not schemas: the client casts
// responses rather than parsing them. The server checks at compile time that
// each Prisma select it sends produces exactly these shapes once serialized to
// JSON (server/src/routes/tickets.ts), so the two can't drift apart unnoticed.
import type { SortOrderValue, TicketCategoryValue, TicketSortFieldValue, TicketStatusValue } from "../constants/tickets";
import type { TicketFilterValues } from "../filters/tickets";

/** The staff user working a ticket — only what showing and picking them needs. */
export interface TicketAssignee {
  id: string;
  name: string;
}

export interface TicketRow {
  id: number;
  subject: string;
  status: TicketStatusValue;
  /** Null until someone categorizes the ticket — inbound email arrives without one. */
  category: TicketCategoryValue | null;
  createdAt: string;
  customer: { name: string | null; email: string };
  /** Null while nobody has picked the ticket up. */
  assignee: TicketAssignee | null;
}

/** One page of the ticket list, filtered and ordered as the server was asked. */
export interface TicketPage {
  tickets: TicketRow[];
  /** Every matching ticket, not just this page's. */
  total: number;
  page: number;
  pageSize: number;
  sort: TicketSortFieldValue;
  order: SortOrderValue;
  /** The filters the server applied; only those present, `{}` for none. */
  filters: TicketFilterValues;
}

/** One email in a ticket's thread. Plain text only — the server never sends HTML bodies. */
export interface TicketMessage {
  id: string;
  fromEmail: string;
  fromName: string | null;
  subject: string;
  bodyText: string;
  receivedAt: string;
}

/** A staff answer on a ticket. Plain text, like the messages; its author is shown by name only. */
export interface TicketReply {
  id: string;
  body: string;
  createdAt: string;
  author: TicketAssignee;
}

/**
 * One ticket as its detail page shows it: the list row plus its email thread
 * and its staff replies, each oldest first.
 */
export interface TicketDetail extends TicketRow {
  messages: TicketMessage[];
  replies: TicketReply[];
}

/** What PATCH /api/tickets/:id answers with: the ticket's editable fields, as saved. */
export type TicketUpdate = Pick<TicketRow, "id" | "status" | "category" | "assignee">;
