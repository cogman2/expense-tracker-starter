import type { NextFunction, Request, Response } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { Role } from "core";
import { auth } from "./auth";
import { prisma } from "./db";

// The shape Better Auth returns from getSession (a { session, user } pair).
type AuthContext = NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>;

// Make the resolved session/user available to downstream handlers in a
// type-safe way. After `requireAuth` runs, `req.auth` is guaranteed present.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

// Route guard: rejects unauthenticated requests with 401, otherwise attaches
// the session/user to `req.auth` and continues.
//
// A soft-deleted user is refused too. Deleting a user revokes their sessions
// and the session-create hook (./auth.ts) blocks new ones, but a sign-in that
// passed the hook just before the delete committed could still finish creating
// a session after the revoke; checking here closes that window.
export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const session = await auth.api.getSession({
    headers: fromNodeHeaders(req.headers),
  });

  if (!session || (await isDeleted(session.user.id))) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }

  req.auth = session;
  next();
}

async function isDeleted(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { deletedAt: true } });
  return !user || user.deletedAt !== null;
}

// Route guard: like requireAuth, but additionally requires the admin role.
// Must run after requireAuth (or be composed with it) so `req.auth` is set.
// This is the server-side counterpart to client/src/RequireAdmin.tsx — the
// client guard is UX only; this is what actually protects admin-only data.
export async function requireAdmin(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (!req.auth) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }

  if (req.auth.user.role !== Role.admin) {
    res.status(403).json({ error: "forbidden" });
    return;
  }

  next();
}
