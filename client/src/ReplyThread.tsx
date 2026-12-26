import { useId } from "react";
import type { TicketReply } from "core";
import { formatDateTime } from "@/lib/format";

function Reply({ reply }: { reply: TicketReply }) {
  return (
    <li className="rounded-md border border-gray-200 bg-gray-50 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">{reply.author.name}</span>
        <time dateTime={reply.createdAt} className="text-gray-500">
          {formatDateTime(reply.createdAt)}
        </time>
      </div>
      <p className="mt-3 text-sm break-words whitespace-pre-wrap">{reply.body}</p>
    </li>
  );
}

/**
 * A ticket's staff replies, in the order given (the server sends them oldest
 * first). Display only: posting a reply, and keeping the cached ticket current
 * afterwards, is the page's ReplyForm.
 */
export function ReplyThread({ replies }: { replies: TicketReply[] }) {
  const headingId = useId();
  return (
    <>
      <h2 id={headingId} className="mt-8 text-lg font-semibold">
        Replies
      </h2>
      {replies.length === 0 ? (
        <p className="mt-3 text-sm text-gray-500">No replies yet.</p>
      ) : (
        <ol aria-labelledby={headingId} className="mt-3 space-y-4">
          {replies.map((reply) => (
            <Reply key={reply.id} reply={reply} />
          ))}
        </ol>
      )}
    </>
  );
}
