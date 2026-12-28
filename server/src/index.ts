import express from "express";
import helmet from "helmet";
import { toNodeHandler } from "better-auth/node";
import { auth } from "./auth";
import { authRateLimiter, rateLimitsApply, signInRateLimiter } from "./rate-limit";
import { prisma } from "./db";
import { startClassificationWorker } from "./auto-classify";
import { startJobs, stopJobs } from "./jobs";
import { ticketsRouter } from "./routes/tickets";
import { usersRouter } from "./routes/users";
import { webhooksRouter } from "./routes/webhooks";
import { jsonErrorHandler } from "./middleware/error-handler";

export interface ApiHealth {
  status: "ok";
  service: string;
  timestamp: string;
}

export interface ApiReadiness {
  status: "ready" | "unavailable";
  database: "up" | "down";
  timestamp: string;
}

const app = express();
const PORT = Number(process.env.PORT ?? 3000);

// Security headers on every response (nosniff, frame and referrer policy, HSTS,
// a strict CSP for these JSON answers), and no X-Powered-By advertising Express.
app.disable("x-powered-by");
app.use(helmet());

// Nothing under /api is cached: ticket answers carry customer names, emails
// and conversations, and auth answers carry sessions. no-store keeps them out
// of the browser's and any proxy's cache, so they don't outlive a sign-out.
// Set before every /api handler, Better Auth's included.
app.use("/api", (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

// Trust the reverse proxy so client IPs (not the proxy's) are the rate-limit
// keys. TRUST_PROXY is the number of proxy hops in front of the app; production
// assumes one. Without a proxy it must stay off, or a client could pick its own
// rate-limit key with an X-Forwarded-For header.
const trustProxy =
  process.env.TRUST_PROXY ?? (process.env.NODE_ENV === "production" ? "1" : undefined);
if (trustProxy !== undefined) app.set("trust proxy", Number(trustProxy));

// Rate limiting for the auth surface: on unless NODE_ENV says development or
// test, so a deployment that forgot NODE_ENV=production is still protected.
// `bun run dev` and the Playwright suite set those values. Registered before
// the auth mount so it runs ahead of the handler.
if (rateLimitsApply(process.env.NODE_ENV)) {
  app.use("/api/auth/sign-in", signInRateLimiter);
  app.use("/api/auth", authRateLimiter);
}

// Better Auth mounts the entire /api/auth/* surface. It must be registered
// before express.json(): the handler consumes the raw request body itself.
// Express 5 names its wildcards: "*splat" matches the rest of the path.
app.all("/api/auth/*splat", toNodeHandler(auth));

// Above the global JSON parser on purpose: inbound emails can be megabytes, and
// once express.json() has read a body (100 KB default) the webhook's own larger
// limit could no longer apply. See routes/webhooks.ts.
app.use(webhooksRouter);

app.use(express.json());

app.get("/health", (_req, res) => {
  const body: ApiHealth = {
    status: "ok",
    service: "helpdesk-server",
    timestamp: new Date().toISOString(),
  };
  res.json(body);
});

app.get("/ready", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    const body: ApiReadiness = {
      status: "ready",
      database: "up",
      timestamp: new Date().toISOString(),
    };
    res.json(body);
  } catch (err) {
    console.error("[server] database readiness check failed", err);
    const body: ApiReadiness = {
      status: "unavailable",
      database: "down",
      timestamp: new Date().toISOString(),
    };
    res.status(503).json(body);
  }
});

// The user routes (profile + admin user administration) live in their own
// module. Mounted after express.json(), which its POST handler depends on.
app.use(usersRouter);

// The ticket list (any signed-in user).
app.use(ticketsRouter);

// Last, so it catches errors from every route above — including body-parser's
// for malformed or oversized JSON, which Express would otherwise answer with an
// HTML page (with a stack trace outside production). Express 5 also hands it any
// error an async route throws or rejects with, so routes need no try/catch.
app.use(jsonErrorHandler);

// Background jobs first (./jobs.ts): inbound email queues work as it is
// stored, so a server whose queue is unreachable must not take email.
await startJobs(startClassificationWorker);

const server = app.listen(PORT, () => {
  console.log(`[server] listening on http://localhost:${PORT}`);
});

async function shutdown(signal: string) {
  console.log(`[server] ${signal} received, shutting down`);
  server.close();
  await stopJobs();
  await prisma.$disconnect();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
