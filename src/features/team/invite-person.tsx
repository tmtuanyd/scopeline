"use client";

import { useState } from "react";
import { Button, ButtonLink } from "@/components/button";
import { CopyText } from "@/components/copy-text";
import { FormError, SelectField, TextField } from "@/components/field";
import { Modal } from "@/components/modal";
import { useAction } from "@/components/use-action";
import { createInvite } from "./actions";

type Props = { slug: string; clients: { id: string; name: string }[] };

export function InvitePerson({ slug, clients }: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const { run, isPending, error, setError } = useAction<{ link: string }>((data) => setLink(data.link));
  const close = () => {
    setIsOpen(false);
    setLink(null);
    setError(null);
  };
  return (
    <>
      <Button variant="primary" onClick={() => setIsOpen(true)}>Invite someone</Button>
      {isOpen && (
        <Modal title={link ? "Send them this link" : "Invite someone"} onClose={close}>
          {link ? (
            <div className="grid gap-3">
              <p className="text-ink-2">It works once, for that address, for 7 days. Scopeline does not send email, so pass it on yourself. You will not see it again.</p>
              <CopyText text={link} label="Invite link" />
            </div>
          ) : (
            <form
              className="grid gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                const [role, clientId = ""] = String(form.get("access")).split(":");
                run(() =>
                  createInvite(slug, {
                    email: String(form.get("email")),
                    access: role === "client" ? { role, clientId } : { role: role === "owner" ? "owner" : "member" },
                  }),
                );
              }}
            >
              <FormError message={error?.message ?? null} />
              {error?.code === "plan_limit" && <ButtonLink href={`/w/${slug}/billing`} size="sm" className="justify-self-start">Compare plans</ButtonLink>}
              <TextField name="email" type="email" label="Email" required data-autofocus autoComplete="off" error={error?.fields.email} />
              <SelectField name="access" label="Access" hint="Clients see their own projects and prices, never hours or rates.">
                <optgroup label="Your team">
                  <option value="member">Team member</option>
                  <option value="owner">Owner</option>
                </optgroup>
                {clients.length > 0 && (
                  <optgroup label="Client portal">
                    {clients.map((client) => (
                      <option key={client.id} value={`client:${client.id}`}>{client.name}</option>
                    ))}
                  </optgroup>
                )}
              </SelectField>
              <Button type="submit" variant="primary" aria-busy={isPending}>Create invite link</Button>
            </form>
          )}
        </Modal>
      )}
    </>
  );
}
