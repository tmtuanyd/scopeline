"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/button";
import { useToast } from "@/components/toast";
import { useAction } from "@/components/use-action";
import { setProjectArchived } from "./actions";

type Props = { slug: string; projectId: string };

export function RestoreProject({ slug, projectId }: Props) {
  const { run, isPending, error } = useAction();
  return (
    <div className="relative z-10 grid gap-1 lg:justify-items-end">
      <Button size="sm" aria-busy={isPending} onClick={() => run(() => setProjectArchived(slug, { projectId, archived: false }))}>
        Restore
      </Button>
      {error && <p role="alert" className="text-sm text-over-text">{error.message}</p>}
    </div>
  );
}

export function ArchiveProject({ slug, projectId }: Props) {
  const router = useRouter();
  const toast = useToast();
  const { run, isPending } = useAction(() => {
    toast({ tone: "info", message: "Project archived. Its hours and change orders are kept." });
    router.push(`/w/${slug}`);
  });
  return (
    <Button size="sm" variant="quiet" aria-busy={isPending} onClick={() => run(() => setProjectArchived(slug, { projectId, archived: true }))}>
      Archive project
    </Button>
  );
}
