import Link from "next/link";
import type { ReactNode } from "react";
import { PauseNotice } from "@/features/billing/pause-notice";
import { AccountMenu } from "@/features/shell/account-menu";
import { DemoBanner } from "@/features/shell/demo-banner";
import { requireClientPage } from "@/server/session";

type Props = { params: Promise<{ slug: string }>; children: ReactNode };

/** The agency's letterhead, not the tool's: clients deal with their agency. */
export default async function PortalLayout({ params, children }: Props) {
  const { slug } = await params;
  const context = await requireClientPage(slug);
  const { actor, workspace } = context;
  return (
    <div className="flex min-h-dvh flex-col bg-surface text-lg">
      <DemoBanner role="client" workspace={workspace} />
      <PauseNotice context={context} />
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between gap-4 px-5 pt-8 sm:px-8">
        <Link href={`/portal/${slug}`} className="text-xl font-semibold">
          {workspace.name}
        </Link>
        <AccountMenu name={actor.userName} detail="Client portal" />
      </header>
      <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-5 py-10 sm:px-8 sm:py-14">
        {children}
      </main>
      <footer className="mx-auto w-full max-w-3xl px-5 pb-8 text-sm text-ink-3 sm:px-8">Shared by {workspace.name} through Scopeline</footer>
    </div>
  );
}
