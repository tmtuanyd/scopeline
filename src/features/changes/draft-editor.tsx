"use client";

import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/button";
import { FormError, SelectField, TextArea, TextField } from "@/components/field";
import { StatusChip } from "@/components/status-chip";
import { useToast } from "@/components/toast";
import { useAction } from "@/components/use-action";
import { totalOf, type Amounts } from "@/domain/change-order";
import { formatHours, parseDuration } from "@/domain/duration";
import { formatMoney, parseMoney, toMoneyInput } from "@/domain/money";
import type { ActionResult } from "@/domain/result";
import type { ChangeOrderVersion } from "@/server/services/change-orders";
import { discardDraft, saveDraft, sendChangeOrder } from "./actions";

type Item = Amounts & { id: string; title: string };
type Props = { slug: string; number: number; version: ChangeOrderVersion; currency: string; items: Item[]; canSend: boolean; clientName: string; listPath: string };

/** A line as typed. Amounts stay text until they are read, so a half-typed number is never lost or guessed. */
type LineText = { key: string; scopeItemId: string; title: string; price: string; budget: string };

const blankLine = (): LineText => ({ key: crypto.randomUUID(), scopeItemId: "", title: "", price: "", budget: "" });

export function DraftEditor({ slug, number, version, currency, items, canSend, clientName, listPath }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [title, setTitle] = useState(version.title);
  const [reason, setReason] = useState(version.reason);
  const [internalNote, setInternalNote] = useState(version.internalNote);
  const [lines, setLines] = useState<LineText[]>(() =>
    version.lines.map((line) => ({ key: line.id, scopeItemId: line.scopeItemId ?? "", title: line.title, price: toMoneyInput(line.priceMinor, currency), budget: formatHours(line.budgetMinutes) })),
  );
  const [showProblems, setShowProblems] = useState(false);

  const parsed = lines.map((line) => ({ scopeItemId: line.scopeItemId || null, title: line.title.trim(), priceMinor: parseMoney(line.price, currency), budgetMinutes: parseDuration(line.budget) || null }));
  const complete = parsed.flatMap(({ priceMinor, budgetMinutes, ...line }) => (line.title && priceMinor !== null && budgetMinutes !== null ? [{ ...line, priceMinor, budgetMinutes }] : []));
  const total = totalOf(complete);
  const isComplete = complete.length === lines.length;

  const save = useAction(() => toast({ tone: "info", message: "Draft saved" }));
  const send = useAction(() => toast({ tone: "info", message: `Sent to ${clientName}` }));
  const discard = useAction(() => router.push(listPath));
  const isBusy = save.isPending || send.isPending || discard.isPending;
  const error = save.error ?? send.error ?? discard.error;

  const change = (key: string, patch: Partial<LineText>) => setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  const store = () => saveDraft(slug, { versionId: version.id, title, reason, internalNote, lines: complete });
  const ifComplete = (work: () => void) => {
    setShowProblems(!isComplete);
    if (isComplete) work();
  };
  const saveAndSend = async (): Promise<ActionResult<void>> => {
    const saved = await store();
    return saved.ok ? sendChangeOrder(slug, { versionId: version.id }) : saved;
  };

  return (
    <form
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        ifComplete(() => save.run(store));
      }}
    >
      <div className="flex items-center gap-3">
        <h2 className="text-xl">Change order {number}</h2>
        <StatusChip status="draft" />
        {version.version > 1 && <span className="text-sm text-ink-3">Version {version.version}</span>}
      </div>
      <FormError message={error?.message ?? null} />
      <TextField label="What changes?" value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={140} />
      <TextArea label="Why it is outside the agreed scope" value={reason} onChange={(event) => setReason(event.target.value)} hint={`${clientName} reads this before deciding.`} maxLength={4000} />
      <fieldset className="grid gap-3">
        <legend className="mb-2 text-sm font-medium text-ink-2">Lines</legend>
        {lines.map((line, index) => {
          const read = parsed[index];
          const taken = new Set(lines.filter((other) => other.key !== line.key).map((other) => other.scopeItemId));
          return (
            <div key={line.key} className="grid grid-cols-2 items-start gap-2 rounded-xl bg-surface p-3 ring-1 ring-line md:grid-cols-[minmax(0,1.6fr)_minmax(0,1.2fr)_6.5rem_5.5rem_auto]">
              <div className="col-span-2 md:col-span-1">
                <TextField label={`Line ${index + 1}`} value={line.title} maxLength={140} onChange={(event) => change(line.key, { title: event.target.value })} error={showProblems && !read?.title ? "Describe the work" : undefined} />
              </div>
              <div className="col-span-2 md:col-span-1">
                <SelectField label="Adds to" value={line.scopeItemId} onChange={(event) => change(line.key, { scopeItemId: event.target.value })}>
                  <option value="">New scope item</option>
                  {items.map((item) => (
                    <option key={item.id} value={item.id} disabled={taken.has(item.id)}>
                      {item.title}
                    </option>
                  ))}
                </SelectField>
              </div>
              <TextField label={`Price (${currency})`} inputMode="decimal" value={line.price} onChange={(event) => change(line.key, { price: event.target.value })} error={showProblems && read?.priceMinor === null ? "Enter an amount" : undefined} />
              <TextField label="Hours" value={line.budget} placeholder="8h" onChange={(event) => change(line.key, { budget: event.target.value })} error={showProblems && read?.budgetMinutes === null ? "Enter hours" : undefined} />
              <Button variant="danger" size="sm" className="col-span-2 justify-self-end md:col-span-1 md:mt-6" aria-label={`Remove line ${index + 1}`} onClick={() => setLines((current) => current.filter((other) => other.key !== line.key))}>
                <Trash2 className="size-4" aria-hidden="true" />
              </Button>
            </div>
          );
        })}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button size="sm" onClick={() => setLines((current) => [...current, blankLine()])}>Add line</Button>
          <p aria-live="polite" className="text-lg">
            <span className="font-semibold">+{formatMoney(total.priceMinor, currency)}</span> <span className="text-ink-2">and {formatHours(total.budgetMinutes)}</span>
          </p>
        </div>
      </fieldset>
      <TextArea label="Internal note" value={internalNote} onChange={(event) => setInternalNote(event.target.value)} hint="Only your team sees this." rows={2} maxLength={4000} />
      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
        {canSend && (
          <Button variant="primary" disabled={isBusy || lines.length === 0} aria-busy={send.isPending} onClick={() => ifComplete(() => send.run(saveAndSend))}>
            Send to {clientName}
          </Button>
        )}
        <Button type="submit" variant={canSend ? "secondary" : "primary"} disabled={isBusy} aria-busy={save.isPending}>Save draft</Button>
        <Button variant="danger" className="ml-auto" disabled={isBusy} onClick={() => discard.run(() => discardDraft(slug, { versionId: version.id }))}>Discard draft</Button>
        {!canSend && <p className="basis-full text-sm text-ink-3">An owner checks the price and sends it.</p>}
      </div>
    </form>
  );
}
