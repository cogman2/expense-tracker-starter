// Machine-to-machine endpoints. No session: callers prove themselves with the
// shared secret (../middleware/require-webhook-secret.ts).
//
// Mounted in src/index.ts ABOVE the global express.json(): emails routinely
// exceed its 100 KB default, and once the global parser has read a body a
// route-level parser cannot raise the limit. This router parses its own bodies.
import express from "express";
import { inboundEmailSchema } from "core";
import { enqueueClassification } from "../auto-classify";
import { ingestEmail } from "../inbound";
import {
  ingestFailureStatus,
  ingestFailureSummary,
  isForSupport,
  supportAddressFrom,
} from "../inbound-rules";
import { requireWebhookSecret } from "../middleware/require-webhook-secret";
import { parseBody } from "../schemas";

export const webhooksRouter = express.Router();

// One parsed email, provider-agnostic (core/src/schemas/tickets.ts). The secret
// is checked before the body is read, so an unauthenticated caller cannot make
// the server parse 5 MB.
webhooksRouter.post(
  "/api/webhooks/inbound-email",
  requireWebhookSecret,
  express.json({ limit: "5mb" }),
  async (req, res) => {
    const email = parseBody(inboundEmailSchema, req.body);

    // Without a support address every email would look misaddressed and be
    // dropped below, so an unset one closes the webhook, like an unset secret.
    const supportAddress = supportAddressFrom();
    if (!supportAddress) {
      res.status(503).json({ error: "webhook not configured" });
      return;
    }

    // Mail that reached the webhook but is not for support (a CC'd alias, a
    // misrouted forward) is acknowledged with a 2xx so the sender does not retry
    // it, and dropped.
    if (!isForSupport(email.to, supportAddress)) {
      res.status(202).json({ outcome: "ignored" });
      return;
    }

    // Caught here rather than left to the JSON error handler so the sender gets
    // this message and the failure is logged. A 500 tells it to retry (the
    // duplicate check makes that retry safe); a 422 says this email can never
    // be stored, so it is not retried forever. The log names the error, not its
    // message, which can quote the email.
    try {
      const { ticketId, outcome } = await ingestEmail(email);
      res.status(outcome === "created" ? 201 : 200).json({ ticketId, outcome });
      // After the answer, so the provider never waits on OpenAI; never throws.
      if (outcome === "created") enqueueClassification(ticketId);
    } catch (err) {
      const status = ingestFailureStatus(err);
      console.error(`[webhooks] inbound email failed (${status}): ${ingestFailureSummary(err)}`);
      res.status(status).json({ error: "could not store the email" });
    }
  },
);
