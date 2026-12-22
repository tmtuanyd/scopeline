"use client";

import { Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/button";
import { FormError, TextField } from "@/components/field";
import { Modal } from "@/components/modal";
import { useAction } from "@/components/use-action";
import { formatHours, parseDuration } from "@/domain/duration";
import { formatMoney, parseMoney, toMoneyInput } from "@/domain/money";
import { addScopeItem, agreeScope, deleteScopeItem, updateScopeItem } from "./actions";

type Item = { id: string; title: string; description: string; priceMinor: number; budgetMinutes: number };
type Props = { slug: string; projectId: string; currency: string; canEdit: boolean; items: Item[] };

/** The scope before it is agreed: free to edit, because nobody has signed up to it yet. */
export function ScopeEditor({ slug, projectId, currency, canEdit, items }: Props) {
  const [editing, setEditing] = useState<Item | "new" | null>(null);
  const [isAgreeing, setIsAgreeing] = useState(false);
  const remove = useAction();
  const agree = useAction(() => setIsAgreeing(false));
  const total = items.reduce((sum, item) => ({ price: sum.price + item.priceMinor, minutes: sum.minutes + item.budgetMinutes }), { price: 0, minutes: 0 });
  return (
    <section aria-labelledby="draft-scope" className="max-w-4xl">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="draft-scope" className="text-xl">Price the scope</h2>
          <p className="max-w-[60ch] text-ink-2">Split the work into items with a price and an hour budget. Once agreed, only a change order your client approves can alter them.</p>
        </div>
        {canEdit && <Button onClick={() => setEditing("new")}>Add scope item</Button>}
      </div>
      <FormError message={remove.error?.message ?? null} />
      <div className="overflow-hidden rounded-xl bg-surface ring-1 ring-line">
        {items.length === 0 ? (
          <p className="px-5 py-10 text-center text-ink-2">No scope items yet. Add the first thing you are selling.</p>
        ) : (
          <ul>
            {items.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-line px-4 py-3 last:border-b-0 sm:px-5">
                <div className="min-w-0 basis-full sm:flex-1 sm:basis-60">
                  <p className="font-medium">{item.title}</p>
                  {item.description && <p className="text-sm text-ink-2">{item.description}</p>}
                </div>
                <p className="sm:w-14 sm:text-right">{formatHours(item.budgetMinutes)}</p>
                <p className="font-medium sm:w-20 sm:text-right">{formatMoney(item.priceMinor, currency)}</p>
                {canEdit && (
                  <div className="ml-auto flex">
                    <Button size="sm" variant="quiet" aria-label={`Edit ${item.title}`} onClick={() => setEditing(item)}>
                      <Pencil className="size-4" aria-hidden="true" />
                    </Button>
                    <Button size="sm" variant="danger" aria-label={`Delete ${item.title}`} aria-busy={remove.isPending} onClick={() => remove.run(() => deleteScopeItem(slug, { scopeItemId: item.id }))}>
                      <Trash2 className="size-4" aria-hidden="true" />
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {items.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-lg">
            <span className="font-semibold">{formatMoney(total.price, currency)}</span> <span className="text-ink-2">for {formatHours(total.minutes)}</span>
          </p>
          {canEdit && <Button variant="primary" onClick={() => setIsAgreeing(true)}>Mark scope as agreed</Button>}
        </div>
      )}
      {isAgreeing && (
        <Modal title="Mark scope as agreed?" onClose={() => setIsAgreeing(false)}>
          <p className="text-ink-2">
            Do this when your client has accepted {formatMoney(total.price, currency)} for {items.length} {items.length === 1 ? "item" : "items"}. The project appears in their portal and the items are locked.
          </p>
          <FormError message={agree.error?.message ?? null} />
          <Button variant="primary" aria-busy={agree.isPending} onClick={() => agree.run(() => agreeScope(slug, { projectId }))}>
            Mark scope as agreed
          </Button>
        </Modal>
      )}
      {editing && <ItemForm slug={slug} projectId={projectId} currency={currency} item={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

function ItemForm({ slug, projectId, currency, item, onClose }: { slug: string; projectId: string; currency: string; item: Item | null; onClose: () => void }) {
  const { run, isPending, error } = useAction(onClose);
  const [problems, setProblems] = useState<{ price?: string; budget?: string }>({});
  const submit = (form: FormData) => {
    const priceMinor = parseMoney(String(form.get("price")), currency);
    const budgetMinutes = parseDuration(String(form.get("budget")));
    setProblems({ ...(priceMinor === null && { price: "Enter an amount, for example 2400" }), ...(!budgetMinutes && { budget: "Enter hours, for example 16 or 7h 30m" }) });
    if (priceMinor === null || !budgetMinutes) return;
    const fields = { title: String(form.get("title")), description: String(form.get("description")), priceMinor, budgetMinutes };
    run(async () => {
      const result = item ? await updateScopeItem(slug, { scopeItemId: item.id, ...fields }) : await addScopeItem(slug, { projectId, ...fields });
      return result.ok ? { ok: true, data: undefined } : result;
    });
  };
  return (
    <Modal title={item ? "Edit scope item" : "Add scope item"} onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit(new FormData(event.currentTarget));
        }}
      >
        <FormError message={error?.message ?? null} />
        <TextField name="title" label="What you will deliver" required maxLength={140} defaultValue={item?.title} data-autofocus error={error?.fields.title} />
        <TextField name="description" label="What is included" maxLength={500} defaultValue={item?.description} />
        <div className="grid grid-cols-2 gap-3">
          <TextField name="price" label={`Price (${currency})`} required inputMode="decimal" defaultValue={item ? toMoneyInput(item.priceMinor, currency) : ""} error={problems.price} />
          <TextField name="budget" label="Hour budget" required placeholder="16h" defaultValue={item ? formatHours(item.budgetMinutes) : ""} error={problems.budget} />
        </div>
        <Button type="submit" variant="primary" aria-busy={isPending}>
          {item ? "Save changes" : "Add scope item"}
        </Button>
      </form>
    </Modal>
  );
}
