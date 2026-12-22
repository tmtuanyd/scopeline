"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/button";
import { FormError, SelectField, TextField } from "@/components/field";
import { Modal } from "@/components/modal";
import { useToast } from "@/components/toast";
import { useAction } from "@/components/use-action";
import { formatDay } from "@/domain/dates";
import { parseDuration } from "@/domain/duration";
import { acceptInScope, createChangeOrder } from "./actions";

type Request = { id: string; projectId: string; title: string; body: string; createdByName: string; createdAt: Date };
type Props = { slug: string; request: Request; items: { id: string; title: string }[]; canResolve: boolean };

/** The moment scope creep is decided: is it covered, or is it a change order? */
export function RequestCard({ slug, request, items, canResolve }: Props) {
  const router = useRouter();
  const [isAccepting, setIsAccepting] = useState(false);
  const draft = useAction<{ id: string }>(({ id }) => router.push(`/w/${slug}/projects/${request.projectId}/changes/${id}`));
  return (
    <article className="rounded-xl border-l-4 border-mark bg-surface p-4 ring-1 ring-line">
      <h3 className="text-base">{request.title}</h3>
      <p className="mt-1 leading-relaxed text-ink-2">{request.body}</p>
      <p className="mt-2 text-sm text-ink-3">
        {request.createdByName}, {formatDay(request.createdAt)}
      </p>
      {canResolve && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="primary" aria-busy={draft.isPending} onClick={() => draft.run(() => createChangeOrder(slug, { projectId: request.projectId, title: request.title, reason: request.body, requestId: request.id }))}>
            Price as change order
          </Button>
          <Button size="sm" onClick={() => setIsAccepting(true)}>
            It is in scope
          </Button>
        </div>
      )}
      {draft.error && <p role="alert" className="mt-2 text-sm text-over-text">{draft.error.message}</p>}
      {isAccepting && <AcceptForm slug={slug} request={request} items={items} onClose={() => setIsAccepting(false)} />}
    </article>
  );
}

function AcceptForm({ slug, request, items, onClose }: Omit<Props, "canResolve"> & { onClose: () => void }) {
  const toast = useToast();
  const [problem, setProblem] = useState<string>();
  const { run, isPending, error } = useAction(() => {
    toast({ tone: "info", message: "Added to the board under To do" });
    onClose();
  });
  return (
    <Modal title="Which scope item covers it?" onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const estimateMinutes = parseDuration(String(form.get("estimate")));
          setProblem(estimateMinutes ? undefined : "Enter hours, for example 3 or 1h 30m");
          if (estimateMinutes) run(() => acceptInScope(slug, { requestId: request.id, scopeItemId: String(form.get("scopeItemId")), estimateMinutes }));
        }}
      >
        <p className="text-ink-2">It becomes a task on that item, and its hours count against the item&apos;s budget.</p>
        <FormError message={error?.message ?? null} />
        <SelectField name="scopeItemId" label="Scope item">
          {items.map((item) => (
            <option key={item.id} value={item.id}>
              {item.title}
            </option>
          ))}
        </SelectField>
        <TextField name="estimate" label="Estimate" required placeholder="3h" error={problem} />
        <Button type="submit" variant="primary" aria-busy={isPending}>
          Add to the board
        </Button>
      </form>
    </Modal>
  );
}
