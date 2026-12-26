import { betterAuth } from "better-auth";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, ROLES, Role } from "core";
import { APIError } from "better-auth/api";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { prisma } from "./db";

/** The shortest BETTER_AUTH_SECRET the server will start with. */
export const MIN_AUTH_SECRET_LENGTH = 32;

/**
 * BETTER_AUTH_SECRET, or a startup error. Unset, Better Auth would fall back to
 * its public default secret everywhere but NODE_ENV=production, so a deployment
 * that forgot NODE_ENV would sign cookies with a key anyone can look up.
 */
export function authSecretFrom(value: string | undefined): string {
  const secret = value?.trim() ?? "";
  if (secret.length < MIN_AUTH_SECRET_LENGTH) {
    throw new Error(
      `BETTER_AUTH_SECRET must be set to at least ${MIN_AUTH_SECRET_LENGTH} random characters ` +
        "(generate one with: openssl rand -base64 32)",
    );
  }
  return secret;
}

// Email/password auth with database-backed sessions. Using a Prisma database
// adapter means sessions are persisted in the `sessions` table by default
// (no cookie-cache opt-in), which is what we want here.
export const auth = betterAuth({
  baseURL: process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
  secret: authSecretFrom(process.env.BETTER_AUTH_SECRET),
  // The browser talks to the app from the Vite dev origin (proxied to here),
  // so it must be trusted or Better Auth rejects requests with "Invalid
  // origin". Override via BETTER_AUTH_TRUSTED_ORIGINS (comma-separated).
  trustedOrigins: (
    process.env.BETTER_AUTH_TRUSTED_ORIGINS ?? "http://localhost:5173"
  )
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
  database: prismaAdapter(prisma, {
    provider: "postgresql",
  }),
  emailAndPassword: {
    enabled: true,
    // Sign-in stays enabled; the public sign-up endpoint is turned off.
    // Accounts must be provisioned another way (e.g. the db:seed script).
    disableSignUp: true,
    // The same bounds createUserSchema applies, so an account an admin can
    // create is always one that can sign in.
    minPasswordLength: MIN_PASSWORD_LENGTH,
    maxPasswordLength: MAX_PASSWORD_LENGTH,
  },
  // Helpdesk role. `input: false` keeps it out of any client-supplied payload;
  // it's set server-side (e.g. by the seed script). Defaults to Role.agent.
  user: {
    additionalFields: {
      role: {
        type: [...ROLES],
        required: false,
        defaultValue: Role.agent,
        input: false,
      },
    },
  },
  // Soft-deleted users (DELETE /api/users/:id) keep their row and credentials,
  // so the password check alone would still let them in. Refusing to create
  // their session blocks every sign-in path; the delete route revokes any
  // sessions they already held.
  databaseHooks: {
    session: {
      create: {
        before: async (session) => {
          const user = await prisma.user.findUnique({
            where: { id: session.userId },
            select: { deletedAt: true },
          });
          if (user?.deletedAt) {
            throw new APIError("FORBIDDEN", { message: "account is disabled" });
          }
        },
      },
    },
  },
});
