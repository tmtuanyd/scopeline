"use client";

import { startTransition, useState } from "react";
import { useToast } from "@/components/toast";
import { settle } from "@/components/use-action";
import { isNoop, withPending, type Move, type PendingMove } from "@/domain/board";
import type { TaskCard } from "@/server/services/tasks";
import { moveTask } from "./actions";

type Tracked = PendingMove & { isConfirmed: boolean };

/**
 * Optimistic moves. The server's order stays untouched in `confirmed`; unanswered moves are a list replayed
 * on top of it. A refused move is taken off the list, which undoes that move and no other. An accepted one
 * stays until the server's new order arrives, so a card never jumps back in between.
 */
export function useBoardMoves(slug: string, confirmed: TaskCard[]) {
  const toast = useToast();
  const [moves, setMoves] = useState<Tracked[]>([]);
  const [seen, setSeen] = useState(confirmed);
  if (seen !== confirmed) {
    setSeen(confirmed);
    setMoves((current) => current.filter((move) => !move.isConfirmed));
  }
  const tasks = withPending(confirmed, moves);

  const commit = (move: Move) => {
    if (isNoop(tasks, move)) return;
    const requestId = crypto.randomUUID();
    setMoves((current) => [...current, { ...move, requestId, isConfirmed: false }]);
    startTransition(async () => {
      const result = await settle(moveTask(slug, move));
      if (result.ok) {
        setMoves((current) => current.map((m) => (m.requestId === requestId ? { ...m, isConfirmed: true } : m)));
        return;
      }
      setMoves((current) => current.filter((m) => m.requestId !== requestId));
      const title = confirmed.find((task) => task.id === move.taskId)?.title ?? "The task";
      toast({ tone: "error", message: `“${title}” moved back. ${result.error.message}`, action: { label: "Try again", run: () => commit(move) } });
    });
  };
  return { tasks, commit };
}
