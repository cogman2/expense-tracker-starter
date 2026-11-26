import { useId, type ReactNode } from "react";
import type { TicketDetail as TicketDetailData, TicketMessage } from "core";

export const formatDate = (iso: string) => new Date(iso).toLocaleDateString();
export const formatDateTime = (iso: string) => new Date(iso).toLocaleString();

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
      {/* Plain text only: the server never sends the HTML body, and
          whitespace-pre-wrap keeps the email's own line breaks. */}
      <p className="mt-3 text-sm break-words whitespace-pre-wrap">{message.bodyText}</p>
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
