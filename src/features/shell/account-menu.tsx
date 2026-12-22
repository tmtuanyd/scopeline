"use client";

import { useRef } from "react";
import { THEMES } from "@/domain/theme";
import { Avatar } from "@/components/avatar";
import { applyTheme, useSignOut } from "./preferences";

const LABELS = { system: "System", light: "Light", dark: "Dark" } as const;

export function AccountMenu({ name, detail }: { name: string; detail: string }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const signOut = useSignOut();
  return (
    <details
      ref={ref}
      className="relative"
      onKeyDown={(event) => {
        if (event.key === "Escape" && ref.current) ref.current.open = false;
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget) && ref.current) ref.current.open = false;
      }}
    >
      <summary className="flex list-none rounded-full [&::-webkit-details-marker]:hidden">
        <span className="sr-only">Account of </span>
        <Avatar name={name} size="md" />
      </summary>
      <div className="absolute right-0 z-30 mt-2 w-60 rounded-xl bg-raised p-1.5 shadow-pop ring-1 ring-line">
        <p className="px-2.5 pt-1.5 font-medium">{name}</p>
        <p className="px-2.5 pb-2 text-sm text-ink-3">{detail}</p>
        <div role="group" aria-label="Theme" className="mb-1 flex rounded-md bg-sunken p-0.5">
          {THEMES.map((theme) => (
            <button key={theme} type="button" onClick={() => applyTheme(theme)} className="flex-1 rounded-[5px] py-1 text-sm text-ink-2 hover:bg-surface hover:text-ink">
              {LABELS[theme]}
            </button>
          ))}
        </div>
        <button type="button" onClick={() => void signOut()} className="block w-full rounded-md px-2.5 py-1.5 text-left hover:bg-hover">
          Sign out
        </button>
      </div>
    </details>
  );
}
