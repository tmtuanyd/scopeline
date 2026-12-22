"use client";

import { useState } from "react";
import { Button } from "@/components/button";
import { CopyText } from "@/components/copy-text";
import { FormError, TextField } from "@/components/field";
import { useAction } from "@/components/use-action";
import { formatDay } from "@/domain/dates";
import type { ApiKey } from "@/server/services/api-keys";
import { createApiKey, deleteApiKey } from "./actions";

export function ApiKeys({ slug, keys, apiUrl }: { slug: string; keys: ApiKey[]; apiUrl: string }) {
  const [token, setToken] = useState<string | null>(null);
  const [name, setName] = useState("");
  const create = useAction<{ token: string }>((data) => {
    setToken(data.token);
    setName("");
  });
  const remove = useAction();
  return (
    <div className="grid gap-6">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          create.run(() => createApiKey(slug, { name }));
        }}
      >
        <div className="w-full max-w-xs">
          <TextField label="Name" placeholder="Invoicing script" required maxLength={60} value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <Button type="submit" variant="primary" aria-busy={create.isPending}>Create key</Button>
      </form>
      <FormError message={create.error?.message ?? remove.error?.message ?? null} />
      {token && (
        <section className="grid gap-3 rounded-xl bg-surface p-4 ring-1 ring-line">
          <h2 className="text-lg">Copy your key now</h2>
          <p className="text-ink-2">Only its hash is stored, so it cannot be shown again.</p>
          <CopyText text={token} label="API key" />
          <pre className="overflow-x-auto rounded-md bg-sunken p-3 text-sm"><code>{`curl ${apiUrl}/projects \\\n  -H "Authorization: Bearer ${token}"`}</code></pre>
        </section>
      )}
      {keys.length === 0 ? (
        <p className="text-ink-3">You have no keys.</p>
      ) : (
        <ul className="overflow-hidden rounded-xl bg-surface ring-1 ring-line">
          {keys.map((key) => (
            <li key={key.id} className="flex items-center gap-4 border-b border-line px-4 py-2.5 last:border-b-0">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{key.name}</p>
                <p className="text-sm text-ink-3">
                  Starts with {key.prefix}, {key.lastUsedAt ? `last used ${formatDay(key.lastUsedAt)}` : "never used"}
                </p>
              </div>
              <Button size="sm" variant="danger" aria-busy={remove.isPending} aria-label={`Delete the key ${key.name}`} onClick={() => remove.run(() => deleteApiKey(slug, { apiKeyId: key.id }))}>Delete</Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
