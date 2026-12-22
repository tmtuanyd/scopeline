"use client";

import { Button } from "@/components/button";
import { FormError, SelectField, TextField } from "@/components/field";
import { useAction } from "@/components/use-action";
import { createWorkspaceInput } from "@/domain/schemas";
import { createWorkspace } from "./actions";

const CURRENCIES = createWorkspaceInput.shape.currency.options;

export function CreateWorkspace() {
  const { run, isPending, error } = useAction<never>();
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const currency = CURRENCIES.find((option) => option === form.get("currency")) ?? "USD";
        run(() => createWorkspace({ name: String(form.get("name")), currency }));
      }}
    >
      <FormError message={error?.message ?? null} />
      <TextField name="name" label="Name of your agency" required minLength={2} maxLength={80} autoComplete="organization" error={error?.fields.name} />
      <SelectField name="currency" label="Currency" hint="All prices in the workspace use it. It cannot be changed later.">
        {CURRENCIES.map((currency) => (
          <option key={currency}>{currency}</option>
        ))}
      </SelectField>
      <Button type="submit" variant="primary" aria-busy={isPending}>Create workspace</Button>
    </form>
  );
}
