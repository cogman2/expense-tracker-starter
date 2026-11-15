// Compile-time checks. Nothing here exists at runtime: a check that fails makes
// `bun run typecheck` fail at the line that uses it.

/** Compiles only when `T` is `true`. */
export type Assert<T extends true> = T;

/**
 * `true` when A and B are assignable to each other. For unions — a union in core
 * and the Prisma enum it must match — that means the same members: neither has a
 * value the other lacks. For object types it means the same keys with matching
 * types: neither has a field the other lacks. Wrapped in tuples so unions are
 * compared whole, not member by member.
 */
export type SameMembers<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

// SameMembers must reject a missing or extra member, or every check built on it
// would pass vacuously.
export type SameMembersRejectsMismatch = Assert<
  SameMembers<"a", "a" | "b"> extends false
    ? SameMembers<"a" | "b", "a"> extends false
      ? SameMembers<"a" | "b", "b" | "a">
      : false
    : false
>;

// Nor may it accept an object with a missing, extra or retyped field: the
// response checks (./routes/tickets.ts) rely on that.
export type SameMembersRejectsObjectMismatch = Assert<
  SameMembers<{ a: string }, { a: string; b: string }> extends false
    ? SameMembers<{ a: string }, { a: number }> extends false
      ? SameMembers<{ a: string; b: number | null }, { b: number | null; a: string }>
      : false
    : false
>;

/**
 * What `res.json(value)` sends for a value of type T, as the client reads it
 * back: a Date becomes its ISO string, arrays and objects are converted member
 * by member, and everything else (strings, numbers, booleans, null) is as it
 * was. Covers what Prisma selects return, not every JSON corner (no toJSON
 * besides Date's, no undefined, no bigint).
 */
export type Json<T> = T extends Date
  ? string
  : T extends readonly (infer U)[]
    ? Json<U>[]
    : T extends object
      ? { [K in keyof T]: Json<T[K]> }
      : T;

export type JsonConvertsDates = Assert<
  SameMembers<
    Json<{ at: Date; maybe: Date | null; list: { at: Date }[]; n: number }>,
    { at: string; maybe: string | null; list: { at: string }[]; n: number }
  >
>;
