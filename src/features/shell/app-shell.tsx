import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/logo";
import { ROLE_LABEL } from "@/domain/labels";
import { PauseNotice } from "@/features/billing/pause-notice";
import { can } from "@/domain/permissions";
import type { StaffActor } from "@/server/actor";
import { mayChange, type Context } from "@/server/session";
import type { CommandLink } from "./command-menu";
import { CommandTrigger } from "./command-trigger";
import { DemoBanner } from "./demo-banner";
import { AccountMenu } from "./account-menu";
import { NavLinks, type NavLink } from "./nav-links";

type Props = { context: Context<StaffActor>; projects: { id: string; name: string; clientName: string; isAgreed: boolean }[]; children: ReactNode };

export function AppShell({ context, projects, children }: Props) {
  const { actor, workspace } = context;
  const base = `/w/${workspace.slug}`;
  const nav: NavLink[] = [
    { label: "Projects", href: base, match: "exact", section: `${base}/projects` },
    { label: "Team", href: `${base}/team`, match: "prefix" },
    ...(can(actor.role, "billing:manage") ? [{ label: "Billing", href: `${base}/billing`, match: "prefix" } as const] : []),
    { label: "API", href: `${base}/api-keys`, match: "prefix" },
  ];
  const commands: CommandLink[] = [
    ...projects.flatMap((project): CommandLink[] => {
      const path = `${base}/projects/${project.id}`;
      const overview = { group: "Projects", label: project.name, href: path, keywords: project.clientName };
      if (!project.isAgreed) return [overview];
      return [
        overview,
        { group: "Boards", label: `${project.name}: board`, href: `${path}/board` },
        ...(mayChange(context, "time:log") ? [{ group: "Do", label: `Log time on ${project.name}`, href: `${path}/time?log=1`, keywords: "hours timer" }] : []),
        { group: "Do", label: `Review changes to ${project.name}`, href: `${path}/changes`, keywords: "requests change orders" },
      ];
    }),
    ...(mayChange(context, "project:manage") ? [{ group: "Do", label: "Start a new project", href: `${base}?new=1` }] : []),
    ...nav.map((link) => ({ group: "Go to", label: link.label, href: link.href })),
    { group: "Go to", label: "API reference", href: "/docs/api" },
  ];
  return (
    <>
      <a href="#main" className="sr-only z-50 rounded-md bg-ink px-3 py-2 text-on-ink focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to content
      </a>
      <DemoBanner role={actor.role} workspace={workspace} />
      <PauseNotice context={context} />
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-[84rem] flex-wrap items-center gap-x-5 gap-y-1 px-3 py-2 sm:px-6">
          <Link href={base} className="flex items-center gap-2.5">
            <Logo />
            <span className="hidden max-w-48 truncate border-l border-line pl-2.5 text-ink-2 lg:block">{workspace.name}</span>
          </Link>
          <div className="order-last w-full sm:order-none sm:w-auto">
            <NavLinks links={nav} label="Workspace" look="bar" />
          </div>
          <div className="ml-auto flex items-center gap-2.5">
            <CommandTrigger links={commands} />
            <AccountMenu name={actor.userName} detail={`${ROLE_LABEL[actor.role]} at ${workspace.name}`} />
          </div>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-[84rem] px-3 py-5 sm:px-6 sm:py-7">
        {children}
      </main>
    </>
  );
}
