import { useId, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiErrorMessage, summarizeTicket } from "@/lib/api";

/**
 * The Summarize button and the summary it fetches: a few bullet points on the
 * ticket and its whole conversation, written by the model on the server.
 *
 * Every click asks for a new summary, so it's a mutation rather than a query:
 * nothing is cached, prefetched or refetched on focus, and each paid call is
 * one the agent asked for. The previous summary stays on screen, dimmed,
 * while the next one loads. The page keys this by ticket id, so another
 * ticket starts with no summary.
 */
export function TicketSummary({ ticketId }: { ticketId: number }) {
  const headingId = useId();
  const [summary, setSummary] = useState<string | null>(null);
  const summarize = useMutation({
    mutationFn: () => summarizeTicket(ticketId),
    onSuccess: setSummary,
  });
  // isPending disables the button only once React re-renders, so clicks in the
  // same instant (a script, a stuck mouse) would each start a paid call. The
  // ref closes that gap, as ReplyForm's does for Polish.
  const busy = useRef(false);
  const onSummarize = () => {
    if (busy.current) return;
    busy.current = true;
    summarize.mutate(undefined, {
      onSettled: () => {
        busy.current = false;
      },
    });
  };

  return (
    <div className="mt-4">
      <Button
        type="button"
        variant="outline"
        disabled={summarize.isPending}
        onClick={onSummarize}
      >
        <Sparkles aria-hidden="true" />
        {summarize.isPending ? "Summarizing…" : "Summarize"}
      </Button>

      {summarize.isError && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {apiErrorMessage(summarize.error, "Could not summarize the ticket.")}
        </p>
      )}

      {/* Always rendered, so screen readers announce each new summary. */}
      <div aria-live="polite">
        {summary !== null && (
          <section
            aria-labelledby={headingId}
            aria-busy={summarize.isPending}
            className="mt-3 rounded-md border border-gray-200 p-4 aria-busy:opacity-60"
          >
            <h3 id={headingId} className="flex items-center gap-1.5 text-sm font-semibold">
              <Sparkles aria-hidden="true" className="size-4" />
              Summary
            </h3>
            <p className="mt-2 text-sm break-words whitespace-pre-wrap">{summary}</p>
          </section>
        )}
      </div>
    </div>
  );
}
