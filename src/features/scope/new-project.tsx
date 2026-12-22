"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, ButtonLink } from "@/components/button";
import { FormError, SelectField, TextField } from "@/components/field";
import { Modal } from "@/components/modal";
import { useAction } from "@/components/use-action";
import { createProject } from "./actions";

type Props = { slug: string; currency: string; clients: { id: string; name: string }[]; startOpen: boolean };

const NEW_CLIENT = "new";

export function NewProject({ slug, clients, startOpen }: Props) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(startOpen);
  const [clientId, setClientId] = useState(clients[0]?.id ?? NEW_CLIENT);
  const { run, isPending, error } = useAction<{ id: string }>(({ id }) => router.push(`/w/${slug}/projects/${id}`));

  const submit = (form: FormData) => {
    const text = (name: string) => String(form.get(name) ?? "");
    run(() =>
      createProject(slug, {
        name: text("name"),
        summary: text("summary"),
        dueOn: text("dueOn") || null,
        client: clientId === NEW_CLIENT ? { name: text("clientName") } : { id: clientId },
      }),
    );
  };

  return (
    <>
      <Button variant="primary" onClick={() => setIsOpen(true)}>
        <Plus className="size-4" aria-hidden="true" />
        New project
      </Button>
      {isOpen && (
        <Modal title="New project" onClose={() => setIsOpen(false)}>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              submit(new FormData(event.currentTarget));
            }}
          >
            <FormError message={error?.message ?? null} />
            {error?.code === "plan_limit" && (
              <ButtonLink href={`/w/${slug}/billing`} variant="secondary" size="sm" className="justify-self-start">
                Compare plans
              </ButtonLink>
            )}
            <TextField name="name" label="Project name" required maxLength={140} data-autofocus error={error?.fields.name} />
            <SelectField label="Client" value={clientId} onChange={(event) => setClientId(event.target.value)}>
              {clients.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                </option>
              ))}
              <option value={NEW_CLIENT}>Add a new client</option>
            </SelectField>
            {clientId === NEW_CLIENT && <TextField name="clientName" label="New client's name" required maxLength={80} />}
            <TextField name="summary" label="Summary" maxLength={300} hint="Your client sees this in their portal." />
            <TextField name="dueOn" label="Due date" type="date" />
            <Button type="submit" variant="primary" aria-busy={isPending}>
              Create project
            </Button>
          </form>
        </Modal>
      )}
    </>
  );
}
