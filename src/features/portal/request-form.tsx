"use client";

import { useRef } from "react";
import { Button } from "@/components/button";
import { FormError, TextArea, TextField } from "@/components/field";
import { useToast } from "@/components/toast";
import { useAction } from "@/components/use-action";
import { createRequest } from "./actions";

export function RequestForm({ slug, projectId, agencyName }: { slug: string; projectId: string; agencyName: string }) {
  const form = useRef<HTMLFormElement>(null);
  const toast = useToast();
  const { run, isPending, error } = useAction(() => {
    form.current?.reset();
    toast({ tone: "info", message: `Sent to ${agencyName}` });
  });
  return (
    <form
      ref={form}
      className="mt-3 grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        run(() => createRequest(slug, { projectId, title: String(data.get("title")), body: String(data.get("body")) }));
      }}
    >
      <p className="text-ink-2">{agencyName} replies with either a yes, if it is part of what we agreed, or a price for you to approve.</p>
      <FormError message={error?.message ?? null} />
      <TextField name="title" label="In one line" required maxLength={140} error={error?.fields.title} />
      <TextArea name="body" label="Details" maxLength={4000} />
      <Button type="submit" className="justify-self-start" aria-busy={isPending}>Send request</Button>
    </form>
  );
}
