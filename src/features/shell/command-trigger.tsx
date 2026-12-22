"use client";

import { Search } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import type { CommandLink } from "./command-menu";

// Loaded on first use: most visits never open it.
const CommandMenu = dynamic(() => import("./command-menu"), { ssr: false });

export function CommandTrigger({ links }: { links: CommandLink[] }) {
  const [isOpen, setIsOpen] = useState(false);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      setIsOpen((open) => !open);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  return (
    <>
      <button type="button" onClick={() => setIsOpen(true)} className="inline-flex h-8 items-center gap-2 rounded-md px-2 text-sm text-ink-3 ring-1 ring-inset ring-line hover:text-ink hover:ring-line-strong sm:min-w-44 sm:px-2.5">
        <Search className="size-4 sm:size-3.5" aria-hidden="true" />
        <span className="sr-only sm:not-sr-only">Search or jump to</span>
        <kbd className="ml-auto hidden font-sans text-xs sm:inline">⌘K</kbd>
      </button>
      {isOpen && <CommandMenu links={links} onClose={() => setIsOpen(false)} />}
    </>
  );
}
