"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/button";
import { useAction } from "@/components/use-action";
import { draftForOverrun } from "./actions";

type Props = { slug: string; projectId: string; scopeItemId: string };

export function DraftForOverrun({ slug, projectId, scopeItemId }: Props) {
  const router = useRouter();
  const { run, isPending, error } = useAction<{ id: string }>(({ id }) => router.push(`/w/${slug}/projects/${projectId}/changes/${id}`));
  return (
    <>
      <Button size="sm" variant="primary" aria-busy={isPending} onClick={() => run(() => draftForOverrun(slug, { scopeItemId }))}>
        Draft a change order for this
      </Button>
      {error && <p role="alert" className="text-sm text-over-text">{error.message}</p>}
    </>
  );
}
