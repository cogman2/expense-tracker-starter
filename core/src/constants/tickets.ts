/**
 * The states a ticket moves through. The single source of truth for both sides:
 * server/src/schemas.ts asserts at compile time that this matches Prisma's
 * TicketStatus enum.
 */
export const TICKET_STATUSES = ["open", "resolved", "closed"] as const;

export type TicketStatusValue = (typeof TICKET_STATUSES)[number];

/**
 * The statuses by name, so code that means one particular status says
 * `TicketStatus.open` rather than repeating the string. The `satisfies` clause
 * keeps it exhaustive and exact, as with `Role` in ./users.ts.
 */
export const TicketStatus = {
  open: "open",
  resolved: "resolved",
  closed: "closed",
} as const satisfies { [S in TicketStatusValue]: S };

/**
 * How each status reads on screen. The values above stay the stored and wire
 * format; these are display only. The `satisfies` clause fails the build when a
 * status is added without a label.
 */
export const TICKET_STATUS_LABELS = {
  open: "Open",
  resolved: "Resolved",
  closed: "Closed",
} as const satisfies { [S in TicketStatusValue]: string };

/**
 * What a ticket is about. Optional on a ticket: inbound email arrives
 * uncategorized, so the column is null until the model classifies the new
 * ticket in the background (server/src/auto-classify.ts) or an agent sets it;
 * it stays null when the model can't. server/src/schemas.ts
 * asserts at compile time that this matches Prisma's TicketCategory enum.
 */
export const TICKET_CATEGORIES = [
  "general_question",
  "technical_question",
  "refund_request",
] as const;

export type TicketCategoryValue = (typeof TICKET_CATEGORIES)[number];

/** The categories by name, kept exhaustive and exact like `TicketStatus`. */
export const TicketCategory = {
  general_question: "general_question",
  technical_question: "technical_question",
  refund_request: "refund_request",
} as const satisfies { [C in TicketCategoryValue]: C };

/**
 * How each category reads on screen. The values above stay the stored and
 * wire format; these are display only. The `satisfies` clause fails the build
 * when a category is added without a label.
 */
export const TICKET_CATEGORY_LABELS = {
  general_question: "General Question",
  technical_question: "Technical Question",
  refund_request: "Refund Request",
} as const satisfies { [C in TicketCategoryValue]: string };

/**
 * The columns GET /api/tickets can sort by. The server owns the ordering (each
 * maps to a Prisma orderBy in server/src/ticket-sort.ts); the client uses these
 * as its table column ids.
 */
export const TICKET_SORT_FIELDS = [
  "id",
  "subject",
  "customer",
  "status",
  "category",
  "assignee",
  "createdAt",
] as const;

export type TicketSortFieldValue = (typeof TICKET_SORT_FIELDS)[number];

/** The sort fields by name, kept exhaustive and exact like `TicketStatus`. */
export const TicketSortField = {
  id: "id",
  subject: "subject",
  customer: "customer",
  status: "status",
  category: "category",
  assignee: "assignee",
  createdAt: "createdAt",
} as const satisfies { [F in TicketSortFieldValue]: F };

/** Sort directions, in Prisma's spelling so the server passes them through. */
export const SORT_ORDERS = ["asc", "desc"] as const;

export type SortOrderValue = (typeof SORT_ORDERS)[number];

/** The directions by name, kept exhaustive and exact like `TicketStatus`. */
export const SortOrder = {
  asc: "asc",
  desc: "desc",
} as const satisfies { [O in SortOrderValue]: O };
