"use client";

import { RotateCcw } from "lucide-react";
import { useState } from "react";
import type { Role } from "@/domain/permissions";
import { useAction } from "@/components/use-action";
import { enterDemoAction, restartDemoAction } from "./demo-actions";

const PERSONAS: { role: Role; label: string; short: string }[] = [
  { role: "owner", label: "Mara, agency owner", short: "Owner" },
  { role: "member", label: "Priya, team member", short: "Team" },
  { role: "client", label: "Ellen, client", short: "Client" },
];

/** Lets a visitor look at the same workspace through three pairs of eyes. */
export function DemoBar({ role, hoursLeft }: { role: Role; hoursLeft: number }) {
  const [target, setTarget] = useState<Role | null>(null);
  const { run, isPending, error } = useAction<never>();
  const shown = isPending && target ? target : role;
  return (
    <div className="bg-[#0f2a2e] text-[#e7f0ee]">
      <div className="mx-auto flex max-w-[84rem] flex-wrap items-center gap-x-4 gap-y-1 px-3 py-1.5 sm:px-6">
        <p className="mr-auto hidden text-sm text-[#a9bfc0] md:block">
          {error ? <span className="text-[#ff9b79]">{error.message}</span> : `Your private demo. Nobody else sees your changes. Deleted in ${hoursLeft}h.`}
        </p>
        <div role="group" aria-label="View the demo as" className="flex flex-1 rounded-md bg-black/25 p-0.5 md:flex-none">
          {PERSONAS.map((persona) => (
            <button
              key={persona.role}
              type="button"
              aria-pressed={shown === persona.role}
              aria-busy={isPending && target === persona.role}
              disabled={isPending}
              onClick={() => {
                if (persona.role === role) return;
                setTarget(persona.role);
                run(() => enterDemoAction(persona.role));
              }}
              className="flex-1 rounded-[5px] px-3 py-1 text-sm font-medium text-[#a9bfc0] transition-colors hover:text-white aria-pressed:bg-mark aria-pressed:text-[#0f2a2e] md:flex-none"
            >
              <span className="sm:hidden">{persona.short}</span>
              <span className="hidden sm:inline">{persona.label}</span>
            </button>
          ))}
        </div>
        <button type="button" disabled={isPending} onClick={() => run(() => restartDemoAction(role))} title="Start over with fresh data" className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm text-[#a9bfc0] hover:text-white disabled:opacity-50">
          <RotateCcw className="size-3.5" aria-hidden="true" />
          <span className="sr-only sm:not-sr-only">Start over</span>
        </button>
      </div>
      {error && <p role="alert" className="px-3 pb-1.5 text-sm text-[#ff9b79] md:hidden">{error.message}</p>}
    </div>
  );
}
