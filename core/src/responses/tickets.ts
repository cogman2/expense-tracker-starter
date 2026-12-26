// What the ticket API answers with, wrapper keys included. Plain types, not
// schemas: the client casts responses rather than parsing them. Each route sends
// through sendJson (server/src/send-json.ts), which compiles only when the body
// serializes to exactly the type here, so the two can't drift apart unnoticed.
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

/** GET /api/tickets: one page of the list, filtered and ordered as the server was asked. */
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

/**
 * One email in a ticket's thread. `bodyHtml` is sanitized on ingest, but it is
 * still untrusted: render it only through the client's sanitizer, never raw.
 */
export interface TicketMessage {
  id: string;
  fromEmail: string;
  fromName: string | null;
  subject: string;
  bodyText: string;
  /** The email's HTML part, sanitized on ingest; null if it had none or nothing safe was left. */
  bodyHtml: string | null;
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

/** GET /api/tickets/:id. 404 when no ticket has the id. */
export interface TicketDetailResponse {
  ticket: TicketDetail;
}

/** GET /api/tickets/assignees: every active staff user, by name. */
export interface AssigneesResponse {
  assignees: TicketAssignee[];
}

/** PATCH /api/tickets/:id. */
export interface TicketUpdateResponse {
  ticket: TicketUpdate;
}

/** POST /api/tickets/:id/replies: 201 with the reply as stored. */
export interface CreateReplyResponse {
  reply: TicketReply;
}

/**
 * POST /api/tickets/:id/replies/polish: the draft (sent as CreateReplyInput)
 * rewritten by the model. Nothing is stored; the agent reviews it and sends it
 * as an ordinary reply.
 */
export interface PolishReplyResponse {
  body: string;
}

/**
 * POST /api/tickets/:id/summary: a few plain-text bullet points ("- …", one per
 * line) summarizing the ticket and its whole conversation. Generated afresh on
 * every call; nothing is stored.
 */
export interface TicketSummaryResponse {
  summary: string;
}
