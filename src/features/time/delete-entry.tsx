"use client";

import { Trash2 } from "lucide-react";
import { Button } from "@/components/button";
import { useToast } from "@/components/toast";
import { settle } from "@/components/use-action";
import { useTransition } from "react";
import { deleteTimeEntry } from "./actions";

export function DeleteEntry({ slug, timeEntryId, label }: { slug: string; timeEntryId: string; label: string }) {
  const toast = useToast();
  const [isPending, startTransition] = useTransition();
  const remove = () =>
    startTransition(async () => {
      const result = await settle(deleteTimeEntry(slug, { timeEntryId }));
      toast(result.ok ? { tone: "info", message: "Time entry deleted" } : { tone: "error", message: result.error.message });
    });
  return (
    <Button size="sm" variant="quiet" aria-label={label} aria-busy={isPending} onClick={remove} className="!px-1.5">
      <Trash2 className="size-3.5" aria-hidden="true" />
    </Button>
  );
}
