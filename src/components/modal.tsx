"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";

type Props = { title: string; onClose: () => void; children: ReactNode; size?: "md" | "lg" };

/** The browser's own modal dialog: it traps focus, closes on Escape and gives focus back to the opener. */
export function Modal({ title, onClose, children, size = "md" }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    // Left alone, the browser would focus the close button, the first control in the dialog.
    (dialog.querySelector<HTMLElement>("[data-autofocus]") ?? dialog.querySelector<HTMLElement>("select, input, textarea"))?.focus();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onPointerDown={(event) => {
        if (event.target === ref.current) ref.current.close();
      }}
      className={`modal m-auto w-[calc(100vw-1.5rem)] rounded-xl bg-raised p-0 text-ink shadow-pop ring-1 ring-line ${size === "lg" ? "max-w-2xl" : "max-w-md"}`}
    >
      <div className="grid gap-4 p-5">
        <header className="flex items-start justify-between gap-4">
          <h2 id={titleId} className="text-lg">
            {title}
          </h2>
          <button type="button" aria-label="Close" onClick={() => ref.current?.close()} className="-m-1.5 rounded-md p-1.5 text-ink-3 hover:bg-hover hover:text-ink">
            <X className="size-4" aria-hidden="true" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
