"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { Button } from "./button";

/** For links and keys that are shown once. The text stays selectable if the clipboard is blocked. */
export function CopyText({ text, label }: { text: string; label: string }) {
  const [isCopied, setIsCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setIsCopied(true);
    } catch {
      setIsCopied(false);
    }
  };
  return (
    <div className="flex gap-2">
      <input readOnly aria-label={label} value={text} onFocus={(event) => event.target.select()} className="h-9 min-w-0 flex-1 rounded-md bg-sunken px-2.5 text-sm" />
      <Button onClick={() => void copy()}>
        {isCopied ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
        <span aria-live="polite">{isCopied ? "Copied" : "Copy"}</span>
      </Button>
    </div>
  );
}
