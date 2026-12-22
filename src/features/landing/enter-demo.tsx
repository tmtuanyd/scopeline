"use client";

import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { useAction } from "@/components/use-action";
import type { Role } from "@/domain/permissions";
import { enterDemoAction } from "@/features/shell/demo-actions";

const DOORS: { role: Role; title: string; text: string }[] = [
  { role: "owner", title: "Agency owner", text: "See two items running over and what it does to the margin." },
  { role: "member", title: "Team member", text: "Move tasks and log hours. No rates, no margin." },
  { role: "client", title: "Client", text: "Approve or decline a change order in the portal." },
];

export function EnterDemo() {
  const [target, setTarget] = useState<Role | null>(null);
  const { run, isPending, error } = useAction<never>();
  return (
    <div>
      <ul className="grid gap-2">
        {DOORS.map((door) => (
          <li key={door.role}>
            <button
              type="button"
              disabled={isPending}
              aria-busy={isPending && target === door.role}
              onClick={() => {
                setTarget(door.role);
                run(() => enterDemoAction(door.role));
              }}
              className="group flex w-full items-center gap-4 rounded-lg bg-[#0f2a2e] px-4 py-3 text-left text-white transition-colors hover:bg-[#1d4046] focus-visible:outline-[#0f2a2e] disabled:opacity-70"
            >
              <span className="flex-1">
                <span className="block text-lg font-semibold">{door.title}</span>
                <span className="block text-[#c4d4d4]">{isPending && target === door.role ? "Preparing your own copy" : door.text}</span>
              </span>
              <ArrowRight className="size-5 shrink-0 text-mark transition-transform duration-150 group-hover:translate-x-0.5" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="mt-3 rounded-lg bg-white px-3.5 py-2.5 text-[#a93008]">{error.message}</p>}
    </div>
  );
}
