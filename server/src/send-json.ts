import type { Response } from "express";
import type { Equal, Json } from "./type-checks";

/**
 * How a body that doesn't match is reported: the compiler's error names this
 * key and shows both shapes, rather than a bare "not assignable to never".
 */
interface ResponseMismatch<Sent, Expected> {
  "this body does not serialize to the route's response type": { sent: Sent; expected: Expected };
}

/**
 * `res.status(status).json(body)`, checked at compile time: it compiles only
 * when `body`, as JSON (`Json`, ./type-checks.ts), is exactly the route's
 * response type — the `ResBody` it was declared with, e.g.
 * `ticketsRouter.get<{ id: string }, TicketDetailResponse>(…)`, which comes
 * from core and is what the client reads the answer as. A field added, dropped,
 * renamed or retyped on either side, in the query or in what the route does
 * with its result, fails `bun run typecheck` at the call.
 */
export function sendJson<Wire, Body>(
  res: Response<Wire>,
  body: Body &
    (Equal<Json<Body>, Wire> extends true ? unknown : ResponseMismatch<Json<Body>, Wire>),
  status = 200,
): void {
  // Checked above: once serialized, the body is a Wire.
  res.status(status).json(body as unknown as Wire);
}
