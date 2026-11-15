import { test } from "bun:test";
import type { Response } from "express";
import { sendJson } from "./send-json";

// The response type a route declares, as core would give it: dates are strings.
interface Wire {
  item: { id: number; at: string; note: string | null };
}

// What a route sends is checked end to end (the e2e specs assert every
// ticket route's status and body); this pins the compile-time half.
/** A stand-in for Express's response; the calls below only need it to exist. */
function fakeResponse(): Response<Wire> {
  const res = { status: () => res, json: () => res };
  return res as unknown as Response<Wire>;
}

// What a Prisma query would hand a route: typed values, with a Date where the
// wire has a string.
const item: { id: number; at: Date; note: string | null } = {
  id: 1,
  at: new Date("2026-11-15T12:00:00.000Z"),
  note: null,
};

// The guarantee every route relies on, checked by `bun run typecheck`: the call
// marked below must fail to compile. If sendJson stopped comparing the body
// with the route's type, or compared it loosely (letting a field that is
// optional on one side and absent on the other through), it would compile, the
// now-unused expect-error directive would be an error, and the typecheck would
// fail. Equal's own rules are pinned in ./type-checks.ts.
test("sendJson compiles only when the body serializes to exactly the route's type", () => {
  const res = fakeResponse();
  const withOptional: { item: typeof item; flag?: boolean } = { item };

  sendJson(res, { item });
  // @ts-expect-error an optional field the type doesn't have
  sendJson(res, withOptional);
});
