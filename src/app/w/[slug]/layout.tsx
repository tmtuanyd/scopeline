import type { ReactNode } from "react";
import { AppShell } from "@/features/shell/app-shell";
import { loadActiveProjects } from "@/server/page";
import { requireStaffPage } from "@/server/session";

type Props = { params: Promise<{ slug: string }>; children: ReactNode };

export default async function WorkspaceLayout({ params, children }: Props) {
  const { slug } = await params;
  const context = await requireStaffPage(slug);
  const projects = await loadActiveProjects(slug);
  return (
    <AppShell context={context} projects={projects.map(({ id, name, clientName, scopeAgreedAt }) => ({ id, name, clientName, isAgreed: scopeAgreedAt !== null }))}>
      {children}
    </AppShell>
  );
}
