import { useId, useRef, useState, type ChangeEvent } from "react";
import { Link, useLocation, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  TICKET_CATEGORIES,
  TICKET_CATEGORY_LABELS,
  TICKET_STATUSES,
  TICKET_STATUS_LABELS,
  createReplySchema,
  ticketIdParamSchema,
  type CreateReplyInput,
  type TicketCategoryValue,
  type TicketDetail as TicketDetailData,
  type TicketReply,
  type TicketStatusValue,
  type UpdateTicketInput,
} from "core";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  apiErrorMessage,
  createReply,
  getAssignees,
  getTicket,
  isNotFound,
  polishReply,
  updateTicket,
} from "@/lib/api";
import { queryKeys } from "@/lib/queryKeys";
import { clearDraft, loadDraft, replyDraftKey, saveDraft } from "@/lib/drafts";
import { useSession } from "./auth-client";
import { ReplyThread } from "./ReplyThread";
import { Detail, TicketDetail } from "./TicketDetail";
import { TicketSummary } from "./TicketSummary";

/**
 * What the list hands its subject links (client/src/TicketsPage.tsx): the list's
 * query string, so "Back to tickets" returns to the same page, sort and filter.
 */
export interface TicketLinkState {
  listSearch?: string;
}

function BackLink() {
  const state = useLocation().state as TicketLinkState | null;
  return (
    <Link
      to={`/tickets${state?.listSearch ?? ""}`}
      className="text-sm text-gray-500 hover:text-gray-900"
    >
      ← Back to tickets
    </Link>
  );
}

/**
 * Posts a reply as the signed-in user. The saved reply is appended to the
 * cached ticket at once, then the ticket refetches so the thread also picks up
 * anyone else's replies. A refused or failed post keeps the typed text.
 *
 * Polish sends the draft to the server, which rewrites it with gpt-5.4-nano;
 * the answer replaces the box's text (and the stored draft) for the agent to
 * review before sending. A failed polish leaves the draft as it was.
 *
 * The textarea has no maxLength on purpose: the browser would silently cut a
 * long paste short (and counts an emoji as two), so the schema's length message
 * says what is wrong instead.
 */
function ReplyForm({ ticketId }: { ticketId: number }) {
  const queryClient = useQueryClient();
  const textareaId = useId();
  const errorId = useId();
  // The unsent text is kept per user and ticket (lib/drafts.ts), so being sent
  // to /login — the session expired, or a sign-out in another tab — does not
  // lose it: reopening the ticket after signing in brings it back.
  const { data: session } = useSession();
  const userId = session?.user.id;
  const draftKey = userId ? replyDraftKey(userId, ticketId) : null;
  const {
    register,
    handleSubmit,
    reset,
    setError,
    clearErrors,
    trigger,
    getValues,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<CreateReplyInput>({
    resolver: zodResolver(createReplySchema),
    defaultValues: { body: draftKey ? loadDraft(draftKey) : "" },
  });
  const [isPolishing, setIsPolishing] = useState(false);
  // isSubmitting (and isPolishing) disable the buttons only once React
  // re-renders; two clicks in the same tick would both get past them — posting
  // the reply twice, or sending while a polish is about to overwrite the box. A
  // ref is set synchronously, so the second one stops here.
  const busy = useRef(false);

  const onSubmit = handleSubmit(async (values) => {
    if (busy.current) return;
    busy.current = true;
    let reply: TicketReply;
    try {
      reply = await createReply(ticketId, values);
    } catch (err) {
      setError("root", { message: apiErrorMessage(err, "Could not send the reply.") });
      return;
    } finally {
      busy.current = false;
    }
    queryClient.setQueryData<TicketDetailData>(queryKeys.tickets.detail(ticketId), (old) =>
      old && !old.replies.some((r) => r.id === reply.id)
        ? { ...old, replies: [...old.replies, reply] }
        : old,
    );
    void queryClient.invalidateQueries({ queryKey: queryKeys.tickets.detail(ticketId) });
    // Explicitly empty: a bare reset() returns to defaultValues, which may be the
    // restored draft, and would put the just-sent text back in the box.
    reset({ body: "" });
    // Sent, so nothing to restore. A failed send returned above: its draft stays.
    if (draftKey) clearDraft(draftKey);
  });

  const onPolish = async () => {
    if (busy.current) return;
    // Same rules as sending: a blank or over-long draft is refused here, with
    // the same message, rather than by the server.
    if (!(await trigger("body"))) return;
    busy.current = true;
    setIsPolishing(true);
    clearErrors("root");
    try {
      // Parsed, as handleSubmit would, so the server gets the trimmed body.
      const draft = createReplySchema.parse(getValues());
      const polished = await polishReply(ticketId, draft);
      setValue("body", polished, { shouldDirty: true });
      if (draftKey) saveDraft(draftKey, polished);
    } catch (err) {
      setError("root", { message: apiErrorMessage(err, "Could not polish the reply.") });
    } finally {
      busy.current = false;
      setIsPolishing(false);
    }
  };

  const isBusy = isSubmitting || isPolishing;
  const error = errors.body?.message ?? errors.root?.message;
  return (
    <form className="mt-4" onSubmit={onSubmit} noValidate>
      <label htmlFor={textareaId} className="text-sm font-medium">
        Reply
      </label>
      <textarea
        id={textareaId}
        rows={5}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm read-only:opacity-60"
        readOnly={isBusy}
        {...register("body", {
          onChange: (event: ChangeEvent<HTMLTextAreaElement>) => {
            if (draftKey) saveDraft(draftKey, event.target.value);
          },
        })}
      />
      {error && (
        <p id={errorId} role="alert" className="mt-1 text-sm text-red-600">
          {error}
        </p>
      )}
      <div className="mt-2 flex gap-2">
        <Button type="button" variant="outline" disabled={isBusy} onClick={onPolish}>
          {isPolishing ? "Polishing…" : "Polish"}
        </Button>
        <Button type="submit" disabled={isBusy}>
          {isSubmitting ? "Sending…" : "Send reply"}
        </Button>
      </div>
    </form>
  );
}

/**
 * Saves a change to one of the ticket's editable fields. Each picker calls this
 * for itself, so pending and error state stay per field. Only the fields this
 * save sent are merged into the cached ticket: the answer's other fields are a
 * snapshot from when it committed, and a slow answer would otherwise overwrite
 * a newer save from another picker. The list shows (and sorts and filters by)
 * these fields too, so every ["tickets", …] query refetches.
 */
function useTicketUpdate(ticketId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateTicketInput) => updateTicket(ticketId, input),
    onSuccess: (saved, input) => {
      const changes: Partial<TicketDetailData> = {
        ...(input.assigneeId !== undefined && { assignee: saved.assignee }),
        ...(input.status !== undefined && { status: saved.status }),
        ...(input.category !== undefined && { category: saved.category }),
      };
      queryClient.setQueryData<TicketDetailData>(queryKeys.tickets.detail(ticketId), (old) =>
        old ? { ...old, ...changes } : old,
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.tickets.all });
    },
  });
}

/** The select's value for "none" (no assignee, no category); real values are never empty. */
const NONE = "";

/**
 * A ticket field that saves on change: a labelled select, disabled until the
 * server answers, and the refusal's message (or `fallback`) when it fails.
 */
function PickerDetail({
  label,
  value,
  options,
  update,
  onChange,
  fallback,
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  update: ReturnType<typeof useTicketUpdate>;
  onChange: (value: string) => void;
  fallback: string;
}) {
  const selectId = useId();
  return (
    <div>
      <dt className="text-gray-500">
        <label htmlFor={selectId}>{label}</label>
      </dt>
      <dd className="mt-0.5">
        <select
          id={selectId}
          className="w-full max-w-48 rounded-md border border-gray-300 px-2 py-1 disabled:opacity-60"
          value={value}
          disabled={update.isPending}
          onChange={(event) => onChange(event.target.value)}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {update.isError && (
          <p role="alert" className="mt-1 text-red-600">
            {apiErrorMessage(update.error, fallback)}
          </p>
        )}
      </dd>
    </div>
  );
}

const STATUS_OPTIONS = TICKET_STATUSES.map((status) => ({
  value: status,
  label: TICKET_STATUS_LABELS[status],
}));

/** Where the ticket stands, changeable by any signed-in user. */
function StatusDetail({ ticket }: { ticket: TicketDetailData }) {
  const update = useTicketUpdate(ticket.id);
  return (
    <PickerDetail
      label="Status"
      value={ticket.status}
      options={STATUS_OPTIONS}
      update={update}
      // Only the listed statuses can be picked.
      onChange={(value) => update.mutate({ status: value as TicketStatusValue })}
      fallback="Could not update the status."
    />
  );
}

const CATEGORY_OPTIONS = [
  { value: NONE, label: "—" },
  ...TICKET_CATEGORIES.map((category) => ({
    value: category,
    label: TICKET_CATEGORY_LABELS[category],
  })),
];

/** What the ticket is about; "—" (null) until someone categorizes it, and can go back to it. */
function CategoryDetail({ ticket }: { ticket: TicketDetailData }) {
  const update = useTicketUpdate(ticket.id);
  return (
    <PickerDetail
      label="Category"
      value={ticket.category ?? NONE}
      options={CATEGORY_OPTIONS}
      update={update}
      onChange={(value) =>
        update.mutate({ category: value === NONE ? null : (value as TicketCategoryValue) })
      }
      fallback="Could not update the category."
    />
  );
}

/**
 * Who works the ticket, changeable by any signed-in user. Without the staff
 * list there is nothing to pick from, so it reads as text.
 */
function AssigneeDetail({ ticket }: { ticket: TicketDetailData }) {
  const update = useTicketUpdate(ticket.id);
  const assignees = useQuery({
    queryKey: queryKeys.tickets.assignees,
    queryFn: ({ signal }) => getAssignees(signal),
  });

  if (!assignees.data) {
    return <Detail label="Assignee">{ticket.assignee?.name ?? "Unassigned"}</Detail>;
  }
  // Keep the current assignee selectable even if the staff list predates them.
  const staff =
    ticket.assignee && !assignees.data.some((a) => a.id === ticket.assignee!.id)
      ? [ticket.assignee, ...assignees.data]
      : assignees.data;

  return (
    <PickerDetail
      label="Assignee"
      value={ticket.assignee?.id ?? NONE}
      options={[
        { value: NONE, label: "Unassigned" },
        ...staff.map((assignee) => ({ value: assignee.id, label: assignee.name })),
      ]}
      update={update}
      onChange={(value) => update.mutate({ assigneeId: value === NONE ? null : value })}
      fallback="Could not assign the ticket."
    />
  );
}

function TicketView({ ticket }: { ticket: TicketDetailData }) {
  return (
    <>
      <TicketDetail ticket={ticket}>
        <Detail label="Ticket #">#{ticket.id}</Detail>
        <StatusDetail ticket={ticket} />
        <CategoryDetail ticket={ticket} />
        <AssigneeDetail ticket={ticket} />
      </TicketDetail>

      {/* Below the messages, above the replies. Keyed so another ticket starts blank. */}
      <TicketSummary key={ticket.id} ticketId={ticket.id} />
      <ReplyThread replies={ticket.replies} />
      <ReplyForm ticketId={ticket.id} />
    </>
  );
}

function TicketSkeleton() {
  return (
    <>
      <Skeleton className="h-8 w-80 max-w-full" />
      <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-9 w-32" />
        ))}
      </div>
      <Skeleton className="mt-8 h-24 w-full" />
    </>
  );
}

const NotFound = () => <p className="text-sm text-gray-500">Ticket not found.</p>;

export function TicketDetailPage() {
  // A malformed id (/tickets/abc) can't name a ticket: say so without asking
  // the server, which would only answer 400. Same rule the server applies.
  const parsedId = ticketIdParamSchema.safeParse(useParams().id);
  const id = parsedId.success ? parsedId.data : null;

  const { data, error, isPending } = useQuery({
    queryKey: queryKeys.tickets.detail(id ?? 0),
    queryFn: ({ signal }) => getTicket(id!, signal),
    enabled: id !== null,
  });

  return (
    <main className="max-w-4xl p-8 font-sans text-gray-900">
      <BackLink />
      <section className="mt-4" aria-busy={id !== null && isPending}>
        {/* A failed background refetch (each save triggers one) keeps showing
            the ticket already loaded; only a 404 means it is gone. */}
        {id === null || isNotFound(error) ? (
          <NotFound />
        ) : data ? (
          <TicketView ticket={data} />
        ) : error ? (
          <p className="text-sm text-red-600">Could not load ticket.</p>
        ) : (
          <TicketSkeleton />
        )}
      </section>
    </main>
  );
}
