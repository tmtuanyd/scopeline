"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/button";
import { FormError, TextField } from "@/components/field";
import { Modal } from "@/components/modal";
import { useAction } from "@/components/use-action";
import { createChangeOrder } from "./actions";

export function NewChangeOrder({ slug, projectId }: { slug: string; projectId: string }) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const { run, isPending, error } = useAction<{ id: string }>(({ id }) => router.push(`/w/${slug}/projects/${projectId}/changes/${id}`));
  return (
    <>
      <Button onClick={() => setIsOpen(true)}>New change order</Button>
      {isOpen && (
        <Modal title="New change order" onClose={() => setIsOpen(false)}>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              const title = String(new FormData(event.currentTarget).get("title"));
              run(() => createChangeOrder(slug, { projectId, title }));
            }}
          >
            <FormError message={error?.message ?? null} />
            <TextField name="title" label="What changes?" required maxLength={140} data-autofocus placeholder="Add gift cards" />
            <Button type="submit" variant="primary" aria-busy={isPending}>Start draft</Button>
          </form>
        </Modal>
      )}
    </>
  );
}
