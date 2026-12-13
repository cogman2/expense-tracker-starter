import { useId, useMemo, type ReactNode } from "react";
import type { TicketDetail as TicketDetailData, TicketMessage } from "core";
import { formatDate, formatDateTime } from "@/lib/format";
import { sanitizeEmailHtml } from "@/lib/sanitize-html";

/** One labelled value in a ticket's `<dl>`. */
export function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-gray-500">{label}</dt>
      <dd className="mt-0.5 break-words">{children}</dd>
    </div>
  );
}

function Message({ message }: { message: TicketMessage }) {
  const html = useMemo(
    () => (message.bodyHtml ? sanitizeEmailHtml(message.bodyHtml) : null),
    [message.bodyHtml],
  );
  return (
    <li className="rounded-md border border-gray-200 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">
          {message.fromName ? `${message.fromName} <${message.fromEmail}>` : message.fromEmail}
        </span>
        <time dateTime={message.receivedAt} className="text-gray-500">
          {formatDateTime(message.receivedAt)}
        </time>
      </div>
      {html ? (
        // The only raw-HTML sink in the app: `html` has just been through
        // DOMPurify (lib/sanitize-html.ts), never use message.bodyHtml directly.
        // contain:paint + overflow-hidden keep anything in it from drawing
        // outside this box, even position:fixed, should a style slip through.
        <div
          className="mt-3 overflow-hidden text-sm break-words [contain:paint] [&_a]:text-blue-600 [&_a]:underline"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        // No HTML part (or nothing safe in it): the plain text, where
        // whitespace-pre-wrap keeps the email's own line breaks.
        <p className="mt-3 text-sm break-words whitespace-pre-wrap">{message.bodyText}</p>
      )}
    </li>
  );
}

/**
 * A ticket's read-only basics: its subject, who sent it, when, and the email
 * thread. The editable fields and the staff replies are the page's to show.
 *
 * `children` are more entries for the details list under the subject (each a
 * `<div>` of `<dt>` + `<dd>`, like `Detail`), listed before the customer and
 * date. The page passes its pickers here so they sit at the top, above the
 * thread, rather than under the Messages heading.
 */
export function TicketDetail({
  ticket,
  children,
}: {
  ticket: Pick<TicketDetailData, "subject" | "customer" | "createdAt" | "messages">;
  children?: ReactNode;
}) {
  const messagesHeadingId = useId();
  return (
    <>
      <h1 className="text-2xl font-bold break-words">{ticket.subject}</h1>
      <dl className="mt-6 grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
        {children}
        <Detail label="Customer">
          {ticket.customer.name ? (
            <>
              {ticket.customer.name}
              <span className="block text-gray-500">{ticket.customer.email}</span>
            </>
          ) : (
            ticket.customer.email
          )}
        </Detail>
        <Detail label="Created">{formatDate(ticket.createdAt)}</Detail>
      </dl>

      <h2 id={messagesHeadingId} className="mt-8 text-lg font-semibold">
        Messages
      </h2>
      {ticket.messages.length === 0 ? (
        <p className="mt-3 text-sm text-gray-500">No messages.</p>
      ) : (
        <ol aria-labelledby={messagesHeadingId} className="mt-3 space-y-4">
          {ticket.messages.map((message) => (
            <Message key={message.id} message={message} />
          ))}
        </ol>
      )}
    </>
  );
}
