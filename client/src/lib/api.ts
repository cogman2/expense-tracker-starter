// The client's HTTP layer. Every call to our own Express API goes through here
// (Better Auth is the exception — it ships its own fetch layer, see auth-client).
import axios from "axios";
import type {
  AssigneesResponse,
  CreateReplyInput,
  CreateReplyResponse,
  CreateUserInput,
  PolishReplyResponse,
  TicketAssignee,
  TicketDetail,
  TicketDetailResponse,
  TicketListQuery,
  TicketPage,
  TicketReply,
  TicketSummaryResponse,
  TicketUpdate,
  TicketUpdateResponse,
  UpdateTicketInput,
  UpdateUserInput,
  UserRole,
} from "core";

// No baseURL: paths are written out in full so the Vite dev proxy rules apply as
// written. The proxy treats them asymmetrically — `/api/users`, `/api/me` and
// `/api/auth` are forwarded untouched, while the generic `/api` rule strips the
// prefix (`/api/health` -> server `/health`) — so a baseURL of "/api" would
// quietly send /health somewhere else.
export const api = axios.create({
  headers: { "Content-Type": "application/json" },
  // Same-origin today, but makes the session cookie explicit: the server's
  // requireAdmin guard authorizes off it.
  withCredentials: true,
});

// When the server refuses a read on auth grounds — 401, no (valid) session;
// 403, not allowed — the session the browser holds may be stale: the user was
// signed out, or an admin demoted them, while this tab stayed open. Listeners
// re-check it (main.tsx refetches the Better Auth session), so the route guards
// see the real user and send them to /login or / instead of leaving them on a
// page that can only fail.
//
// Reads only (GET). A refused write is a form the user just submitted:
// redirecting would throw away what they typed (a reply, say). They stay put
// with their input and apiErrorMessage's explanation; the next read, or the
// tab regaining focus (Better Auth refetches the session then), corrects the
// guards.
//
// Registered from outside, not imported, so this module stays free of the
// auth client: component tests replace that module.
type AuthRejectedListener = () => void;
const authRejectedListeners = new Set<AuthRejectedListener>();

/** Calls `listener` whenever the server answers a GET with 401 or 403. Returns an unsubscribe. */
export function onAuthRejected(listener: AuthRejectedListener): () => void {
  authRejectedListeners.add(listener);
  return () => {
    authRejectedListeners.delete(listener);
  };
}

api.interceptors.response.use(undefined, (err: unknown) => {
  const status = axios.isAxiosError(err) ? err.response?.status : undefined;
  const isRead = axios.isAxiosError(err) && err.config?.method?.toLowerCase() === "get";
  if (isRead && (status === 401 || status === 403)) {
    for (const listener of authRejectedListeners) listener();
  }
  // The caller still gets the original error, server message and all.
  return Promise.reject(err);
});

export interface ApiHealth {
  status: "ok";
  service: string;
  timestamp: string;
}

export interface UserRow {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
}

// The user payloads are defined once, in the package both sides import
// (core/src/schemas/users.ts), so this module cannot describe a body the server rejects.
// Re-exported because callers (UsersPage, the specs) import them from here.
export type { CreateUserInput, UpdateUserInput };

// Each helper takes an optional AbortSignal. TanStack Query hands one to every
// queryFn, so passing it through is what makes an in-flight read abort when the
// component unmounts or a newer request supersedes it.
export async function getHealth(signal?: AbortSignal): Promise<ApiHealth> {
  const { data } = await api.get<ApiHealth>("/api/health", { signal });
  return data;
}

export async function getUsers(signal?: AbortSignal): Promise<UserRow[]> {
  const { data } = await api.get<{ users: UserRow[] }>("/api/users", { signal });
  return data.users;
}

// The create response omits createdAt — only the list endpoint returns it.
export async function createUser(
  input: CreateUserInput,
  signal?: AbortSignal,
): Promise<Omit<UserRow, "createdAt">> {
  const { data } = await api.post<{ user: Omit<UserRow, "createdAt"> }>(
    "/api/users",
    input,
    { signal },
  );
  return data.user;
}

// Edits name, email and role. Like create, the response omits createdAt — only
// the list endpoint reports it — so callers refresh the list rather than patching
// the returned row into place.
export async function updateUser(
  id: string,
  input: UpdateUserInput,
  signal?: AbortSignal,
): Promise<Omit<UserRow, "createdAt">> {
  const { data } = await api.patch<{ user: Omit<UserRow, "createdAt"> }>(
    `/api/users/${id}`,
    input,
    { signal },
  );
  return data.user;
}

// Soft-deletes a user. The server answers 204 with no body; admins cannot be
// deleted (409).
export async function deleteUser(id: string, signal?: AbortSignal): Promise<void> {
  await api.delete(`/api/users/${id}`, { signal });
}

// The server filters and sorts (it is the only side that sees every page), so
// the filters and sort go out as query params alongside the page. An absent
// filter is left out of the query string (axios drops undefined params).
export async function getTickets(
  query: TicketListQuery,
  signal?: AbortSignal,
): Promise<TicketPage> {
  const { data } = await api.get<TicketPage>("/api/tickets", {
    params: query,
    signal,
  });
  return data;
}

// 404 when no ticket has this id; callers tell that apart from other failures.
export async function getTicket(id: number, signal?: AbortSignal): Promise<TicketDetail> {
  const { data } = await api.get<TicketDetailResponse>(`/api/tickets/${id}`, {
    signal,
  });
  return data.ticket;
}

// Every active staff user a ticket can be assigned to, by name.
export async function getAssignees(signal?: AbortSignal): Promise<TicketAssignee[]> {
  const { data } = await api.get<AssigneesResponse>(
    "/api/tickets/assignees",
    { signal },
  );
  return data.assignees;
}

// Changes any of a ticket's assignee, status and category; absent fields stay as
// they are, and null unassigns or uncategorizes. Answers with the fields as saved.
export async function updateTicket(
  id: number,
  input: UpdateTicketInput,
  signal?: AbortSignal,
): Promise<TicketUpdate> {
  const { data } = await api.patch<TicketUpdateResponse>(`/api/tickets/${id}`, input, {
    signal,
  });
  return data.ticket;
}

// Posts a staff reply as the signed-in user; answers 201 with the reply as stored
// (body trimmed). Nothing is emailed yet. 404 when the ticket is gone.
export async function createReply(
  ticketId: number,
  input: CreateReplyInput,
  signal?: AbortSignal,
): Promise<TicketReply> {
  const { data } = await api.post<CreateReplyResponse>(
    `/api/tickets/${ticketId}/replies`,
    input,
    { signal },
  );
  return data.reply;
}

// Asks the model (gpt-5.4-nano, server-side) to rewrite a draft reply; answers
// with the polished text. Nothing is stored. 503 when the server has no OpenAI
// key, 502 when the model call fails, 429 when polishing too often.
export async function polishReply(
  ticketId: number,
  input: CreateReplyInput,
  signal?: AbortSignal,
): Promise<string> {
  const { data } = await api.post<PolishReplyResponse>(
    `/api/tickets/${ticketId}/replies/polish`,
    input,
    { signal },
  );
  return data.body;
}

// Asks the model (server-side) to summarize the ticket and its whole
// conversation; answers with the summary's bullet points as plain text. A fresh
// summary every call, nothing stored, so callers should not cache it. 503 when
// the server has no OpenAI key, 502 when the model call fails, 429 when
// summarizing too often.
export async function summarizeTicket(ticketId: number, signal?: AbortSignal): Promise<string> {
  const { data } = await api.post<TicketSummaryResponse>(`/api/tickets/${ticketId}/summary`, undefined, {
    signal,
  });
  return data.summary;
}

/** Shown for a 401: the session ended while the form was open. */
export const SESSION_EXPIRED_MESSAGE =
  "Your session has expired. Copy anything you typed, then sign in again and retry.";
/** Shown for a 403: the user's role no longer allows this. */
export const FORBIDDEN_MESSAGE =
  "You no longer have permission to do this. Your access may have changed.";

// Surfaces the server's `{ error }` message from a failed response, falling back
// to `fallback` for cancellations, network errors, or any response without one.
// 401 and 403 get client wording instead: the server only ever says
// "unauthorized" / "forbidden" there, which tells the user nothing about what
// happened or what to do — and a write refused this way keeps them on the form
// (see the interceptor above), so the message is all they get.
export function apiErrorMessage(err: unknown, fallback: string): string {
  // A cancellation is not a server error — it carries no message worth showing.
  if (axios.isCancel(err)) {
    return fallback;
  }
  if (axios.isAxiosError(err)) {
    if (err.response?.status === 401) return SESSION_EXPIRED_MESSAGE;
    if (err.response?.status === 403) return FORBIDDEN_MESSAGE;
    const data = err.response?.data as { error?: string } | undefined;
    if (typeof data?.error === "string") {
      return data.error;
    }
  }
  return fallback;
}

/** Whether a failed request was the server answering 404 — "no such thing", not a fault. */
export function isNotFound(err: unknown): boolean {
  return axios.isAxiosError(err) && err.response?.status === 404;
}
