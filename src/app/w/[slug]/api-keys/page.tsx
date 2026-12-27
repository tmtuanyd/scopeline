import type { Metadata } from "next";
import Link from "next/link";
import { ApiKeys } from "@/features/api-keys/api-keys";
import { ReadOnlyWhenPaused } from "@/features/billing/pause-notice";
import { env } from "@/server/env";
import { listApiKeys } from "@/server/services/api-keys";
import { requireStaffPage } from "@/server/session";

export const metadata: Metadata = { title: "API keys" };

export default async function ApiKeysPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { actor, workspace } = await requireStaffPage(slug);
  return (
    <div className="max-w-3xl">
      <h1 className="text-2xl">API keys</h1>
      <p className="mt-1 mb-5 max-w-[65ch] text-ink-2">
        A key does what you can do in this workspace, nothing more. See the <Link href="/docs/api" className="text-ink underline underline-offset-4">API reference</Link> for the requests.
      </p>
      <ReadOnlyWhenPaused workspace={workspace}>
        <ApiKeys slug={slug} keys={await listApiKeys(actor)} apiUrl={`${env().APP_URL}/api/v1`} />
      </ReadOnlyWhenPaused>
    </div>
  );
}
