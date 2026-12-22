import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/logo";
import { ERROR_STATUS } from "@/domain/errors";
import { LIMIT_PER_MINUTE } from "@/server/api/operation";
import { openApiDocument } from "@/server/api/openapi";
import { operations } from "@/server/api/operations";
import { env } from "@/server/env";

export const metadata: Metadata = { title: "API reference" };
export const dynamic = "force-dynamic";

type Schema = { type?: string; properties?: Record<string, Schema>; required?: string[]; description?: string; items?: Schema; enum?: string[]; nullable?: boolean; anyOf?: Schema[]; format?: string };

/** Rendered from the same OpenAPI document that clients download. */
export default function ApiReferencePage() {
  const base = env().APP_URL;
  const document = openApiDocument(base) as { paths: Record<string, Record<string, { requestBody?: { content: { "application/json": { schema: Schema } } }; parameters: { name: string; in: string; required: boolean; description?: string; schema: Schema }[] }>> };
  const byTag = Map.groupBy(Object.values(operations), (operation) => operation.tag);
  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-8">
      <Link href="/"><Logo className="text-lg" /></Link>
      <main className="py-10">
        <h1 className="text-3xl">API reference</h1>
        <p className="mt-3 max-w-[68ch] text-lg leading-relaxed text-ink-2">
          Read projects and scope, log time and prepare change orders from your own scripts. A key has the rights of the person who made it and sees one workspace. Approving a change order is not in the API: only a client can do that, signed in to the portal.
        </p>
        <pre className="mt-5 overflow-x-auto rounded-lg bg-[#0f2a2e] p-4 text-sm leading-relaxed text-[#e7f0ee]"><code>{`curl ${base}/api/v1/projects \\\n  -H "Authorization: Bearer slk_your_key"`}</code></pre>
        <p className="mt-3 text-ink-2">
          Create a key under API in your workspace, the demo included. <a href="/api/v1/openapi.json" className="text-ink underline underline-offset-4">Download the OpenAPI 3 document</a>. Limit: {LIMIT_PER_MINUTE} requests a minute per key.
        </p>
        {[...byTag].map(([tag, entries]) => (
          <section key={tag} className="mt-12">
            <h2 className="mb-3 text-xl">{tag}</h2>
            <ul className="overflow-hidden rounded-xl bg-surface ring-1 ring-line">
              {entries.map((operation) => {
                const entry = document.paths[operation.path]?.[operation.method.toLowerCase()];
                const body = entry?.requestBody?.content["application/json"].schema;
                return (
                  <li key={operation.id} className="border-b border-line last:border-b-0">
                    <details className="group">
                      <summary className="grid gap-x-4 px-4 py-3 hover:bg-hover sm:grid-cols-[4rem_1fr]">
                        <span className="font-semibold">{operation.method}</span>
                        <span className="min-w-0">
                          <code className="font-sans font-medium break-words">{operation.path}</code>
                          <span className="block text-ink-2">{operation.summary}</span>
                        </span>
                      </summary>
                      <div className="grid gap-4 px-4 pb-4 text-sm sm:pl-24">
                        <p className="text-ink-2">Needs the {operation.permission} permission.</p>
                        {entry && entry.parameters.length > 0 && (
                          <FieldList title="Parameters" fields={entry.parameters.map((p) => ({ name: p.name, type: typeOf(p.schema), isRequired: p.required, note: p.description }))} />
                        )}
                        {body && <FieldList title="JSON body" fields={fieldsOf(body)} />}
                      </div>
                    </details>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        <section className="mt-12">
          <h2 className="mb-3 text-xl">Errors</h2>
          <p className="max-w-[68ch] text-ink-2">Every error has the same shape: a code to act on, a message to show, messages per input field, and a request id to quote when you ask for help.</p>
          <dl className="mt-3 grid max-w-sm grid-cols-[1fr_auto] gap-y-1">
            {Object.entries(ERROR_STATUS).map(([code, status]) => (
              <div key={code} className="col-span-2 grid grid-cols-subgrid border-t border-line py-1">
                <dt>{code}</dt>
                <dd>{status}</dd>
              </div>
            ))}
          </dl>
        </section>
      </main>
    </div>
  );
}

type FieldInfo = { name: string; type: string; isRequired: boolean; note?: string | undefined };

function FieldList({ title, fields }: { title: string; fields: FieldInfo[] }) {
  return (
    <div>
      <h3 className="mb-1 text-sm">{title}</h3>
      <ul>
        {fields.map((field) => (
          <li key={field.name} className="border-t border-line py-1.5">
            <span className="font-medium">{field.name}</span> <span className="text-ink-3">{field.type}{field.isRequired ? "" : ", optional"}</span>
            {field.note && <span className="block text-ink-2">{field.note}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

const fieldsOf = (schema: Schema): FieldInfo[] =>
  Object.entries(schema.properties ?? {}).map(([name, property]) => ({ name, type: typeOf(property), isRequired: schema.required?.includes(name) ?? false, note: property.description }));

function typeOf(schema: Schema): string {
  const suffix = schema.nullable ? " or null" : "";
  if (schema.enum) return schema.enum.join(" | ") + suffix;
  if (schema.anyOf) return schema.anyOf.map(typeOf).join(" or ") + suffix;
  if (schema.type === "array") return `list of { ${Object.keys(schema.items?.properties ?? {}).join(", ")} }`;
  if (schema.type === "object") return `{ ${Object.keys(schema.properties ?? {}).join(", ")} }`;
  return (schema.format ?? schema.type ?? "value") + suffix;
}
