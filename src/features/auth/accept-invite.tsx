"use client";

import { Button } from "@/components/button";
import { FormError } from "@/components/field";
import { useAction } from "@/components/use-action";
import { acceptInvite } from "./actions";

export function AcceptInvite({ token }: { token: string }) {
  const { run, isPending, error } = useAction<never>();
  return (
    <div className="grid gap-4">
      <FormError message={error?.message ?? null} />
      <Button variant="primary" aria-busy={isPending} onClick={() => run(() => acceptInvite(token))}>Accept invite</Button>
    </div>
  );
}
