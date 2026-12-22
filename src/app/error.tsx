"use client";

import { Button } from "@/components/button";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="grid min-h-[60vh] place-content-center justify-items-start gap-3 px-4">
      <h1 className="text-2xl">This page could not be loaded</h1>
      <p className="max-w-[50ch] text-ink-2">Your data is safe. Try again, and if it keeps happening, quote reference {error.digest ?? "unknown"}.</p>
      <Button variant="primary" onClick={reset}>Try again</Button>
    </main>
  );
}
