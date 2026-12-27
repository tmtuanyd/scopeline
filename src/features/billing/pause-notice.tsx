import Link from "next/link";
import type { ReactNode } from "react";
import { formatDay } from "@/domain/dates";
import { can } from "@/domain/permissions";
import type { Context, Workspace } from "@/server/session";

/** On every page of a paused workspace, so that a missing button is never a riddle. */
export function PauseNotice({ context: { actor, workspace } }: { context: Context }) {
  if (!workspace.pausedUntil) return null;
  return (
    <p role="status" className="bg-mark-soft px-3 py-2 text-center text-base text-mark-text sm:px-6">
      {workspace.name} is paused until {formatDay(workspace.pausedUntil)}. You can read everything, but nothing can be changed.{" "}
      {can(actor.role, "billing:manage") && (
        <Link href={`/w/${workspace.slug}/billing`} className="font-medium whitespace-nowrap underline underline-offset-4">
          Come back early
        </Link>
      )}
    </p>
  );
}

/** Shows forms and buttons as they are, switched off. A disabled fieldset does that to every control inside it. */
export function ReadOnlyWhenPaused({ workspace, children }: { workspace: Workspace; children: ReactNode }) {
  return (
    <fieldset disabled={workspace.pausedUntil !== null} className="contents">
      {children}
    </fieldset>
  );
}
