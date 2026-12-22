"use client";

import { useState } from "react";
import { Button } from "@/components/button";
import { FormError, TextArea } from "@/components/field";
import { Modal } from "@/components/modal";
import { useToast } from "@/components/toast";
import { useAction } from "@/components/use-action";
import { decide } from "./actions";

type Choice = "approved" | "declined";
type Props = { slug: string; versionId: string; total: string; signer: string };

/** Both answers ask once more, because neither can be taken back. */
export function Decision({ slug, versionId, total, signer }: Props) {
  const toast = useToast();
  const [choice, setChoice] = useState<Choice | null>(null);
  const [note, setNote] = useState("");
  const { run, isPending, error } = useAction(() => toast({ tone: "info", message: choice === "approved" ? "Approved" : "Declined" }));
  const isApproving = choice === "approved";
  return (
    <section aria-label="Your decision" className="mt-10 flex flex-wrap gap-3">
      <Button size="lg" variant="primary" onClick={() => setChoice("approved")}>Approve {total}</Button>
      <Button size="lg" onClick={() => setChoice("declined")}>Decline</Button>
      {choice && (
        <Modal title={isApproving ? `Approve ${total}?` : "Decline this change?"} onClose={() => setChoice(null)}>
          <p className="text-ink-2">
            {isApproving ? "It becomes part of the agreed scope and the project price right away." : "Nothing changes in the project. The agency can send you a new version."} Your decision is recorded as {signer} and cannot be undone.
          </p>
          <FormError message={error?.message ?? null} />
          <TextArea label={isApproving ? "Note for the agency (optional)" : "What should be different? (optional)"} value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} />
          <Button variant="primary" size="lg" aria-busy={isPending} onClick={() => run(() => decide(slug, { versionId, decision: choice, note }))}>
            {isApproving ? "Approve change order" : "Decline change order"}
          </Button>
        </Modal>
      )}
    </section>
  );
}
