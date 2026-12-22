"use client";

import { useState, useTransition } from "react";
import type { ActionError, ActionResult } from "@/domain/result";

const OFFLINE: ActionError = { code: "unavailable", message: "Could not reach the server. Check your connection and try again.", fields: {}, requestId: "" };

/** A call that never reached the server fails the same way as one the server refused. */
export async function settle<T>(call: Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  return call.catch(() => ({ ok: false, error: OFFLINE }));
}

/** Pending and error state for one form or button. `onDone` runs only after the server accepted the change. */
export function useAction<T>(onDone: (data: T) => void = () => {}) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<ActionError | null>(null);
  const run = (call: () => Promise<ActionResult<T>>) =>
    startTransition(async () => {
      const result = await settle(call());
      setError(result.ok ? null : result.error);
      if (result.ok) onDone(result.data);
    });
  return { run, isPending, error, setError };
}
