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

/**
 * `true` only when A and B are the same type: same keys, same field types, and
 * the same optional and readonly modifiers, at every depth. Stricter than
 * SameMembers, which lets a field that is optional on one side and absent on
 * the other through — the response checks (./send-json.ts) can't allow that,
 * or a field core promises and the server never sends would compile.
 */
export type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

// Equal must reject a retyped or optional-only field, nested too, and must accept the same shape written two ways (an interface that
// extends another, against one flat object type), or the response checks would
// either pass vacuously or fail on types that are really the same.
interface EqualBase {
  a: string;
}
interface EqualExtended extends EqualBase {
  list: { at: string }[];
}
export type EqualRejectsMismatch = Assert<
  [
    Equal<{ a: string }, { a: number }>,
    Equal<{ a: string }, { a: string; b?: string }>,
    Equal<{ list: { at: string }[] }, { list: { at: string; x?: number }[] }>,
  ] extends [false, false, false]
    ? Equal<EqualExtended, { a: string; list: { at: string }[] }>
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
  Equal<
    Json<{ at: Date; maybe: Date | null; list: { at: Date }[]; n: number }>,
    { at: string; maybe: string | null; list: { at: string }[]; n: number }
  >
>;
