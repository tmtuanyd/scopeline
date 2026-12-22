"use client";

import { Button } from "@/components/button";
import { useToast } from "@/components/toast";
import { useAction } from "@/components/use-action";
import type { ChangeOrderStatus } from "@/domain/change-order";
import { reviseChangeOrder, withdrawChangeOrder } from "./actions";

type Props = { slug: string; changeOrderId: string; versionId: string; status: Exclude<ChangeOrderStatus, "draft">; canSend: boolean; clientName: string };

export function VersionActions({ slug, changeOrderId, versionId, status, canSend, clientName }: Props) {
  const toast = useToast();
  const withdraw = useAction(() => toast({ tone: "info", message: "Withdrawn. Start a new version when you are ready." }));
  const revise = useAction();
  const error = withdraw.error ?? revise.error;
  return (
    <div className="flex flex-wrap items-center gap-3">
      {status === "sent" && (
        <>
          <p className="text-ink-2">{clientName} can approve or decline this in their portal.</p>
          {canSend && (
            <Button size="sm" aria-busy={withdraw.isPending} onClick={() => withdraw.run(() => withdrawChangeOrder(slug, { versionId }))}>
              Withdraw
            </Button>
          )}
        </>
      )}
      {status === "approved" && <p className="text-ink-2">Added to the scope and the budget. This version can no longer change.</p>}
      {(status === "declined" || status === "withdrawn") && (
        <Button variant="primary" aria-busy={revise.isPending} onClick={() => revise.run(() => reviseChangeOrder(slug, { changeOrderId }))}>
          Start a new version
        </Button>
      )}
      {error && <p role="alert" className="text-sm text-over-text">{error.message}</p>}
    </div>
  );
}
