import type { Metadata } from "next";
import { AuditTrail } from "@/components/audit-trail";
import { can } from "@/domain/permissions";
import { ProjectOverviewView } from "@/features/scope/project-overview";
import { ScopeEditor } from "@/features/scope/scope-editor";
import { withActor } from "@/server/db/client";
import { loadOverview, loadTasks } from "@/server/page";
import { listAudit } from "@/server/services/audit";
import { requireStaffPage } from "@/server/session";

type Props = { params: Promise<{ slug: string; projectId: string }>; searchParams: Promise<{ item?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, projectId } = await params;
  return { title: (await loadOverview(slug, projectId)).project.name };
}

export default async function ProjectPage({ params, searchParams }: Props) {
  const { slug, projectId } = await params;
  const { actor, workspace } = await requireStaffPage(slug);
  const overview = await loadOverview(slug, projectId);
  if (!overview.project.scopeAgreedAt) {
    return <ScopeEditor slug={slug} projectId={projectId} currency={workspace.currency} canEdit={can(actor.role, "scope:edit")} items={overview.items} />;
  }
  const audit = await withActor(actor, (tx) => listAudit(tx, { projectId }, { before: null, limit: 8 }));
  return (
    <ProjectOverviewView
      slug={slug}
      currency={workspace.currency}
      overview={overview}
      tasks={await loadTasks(slug, projectId)}
      canArchive={can(actor.role, "project:manage")}
      openItemId={(await searchParams).item ?? null}
      activity={<AuditTrail entries={audit} />}
    />
  );
}
