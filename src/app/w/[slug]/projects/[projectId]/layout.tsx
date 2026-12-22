import type { ReactNode } from "react";
import { formatDay } from "@/domain/dates";
import { can } from "@/domain/permissions";
import { QuickActions } from "@/features/board/quick-actions";
import { NavLinks } from "@/features/shell/nav-links";
import { loadActiveProjects, loadOverview, loadTasks, loadTeam } from "@/server/page";
import { requireStaffPage } from "@/server/session";

type Props = { params: Promise<{ slug: string; projectId: string }>; children: ReactNode };

export default async function ProjectLayout({ params, children }: Props) {
  const { slug, projectId } = await params;
  const { actor } = await requireStaffPage(slug);
  const { project, items } = await loadOverview(slug, projectId);
  const summary = (await loadActiveProjects(slug)).find((candidate) => candidate.id === project.id);
  const base = `/w/${slug}/projects/${project.id}`;
  const canWork = project.scopeAgreedAt !== null && project.archivedAt === null && can(actor.role, "task:manage");
  return (
    <>
      <header className="mb-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl">{project.name}</h1>
            <p className="text-ink-2">
              {project.clientName}
              {project.dueOn && `, due ${formatDay(project.dueOn)}`}
              {project.archivedAt && ", archived"}
            </p>
          </div>
          {canWork && <QuickActions slug={slug} projectId={project.id} items={items} tasks={await loadTasks(slug, project.id)} members={staffOf(await loadTeam(slug))} />}
        </div>
        {project.scopeAgreedAt && (
          <div className="mt-2 border-b border-line">
            <NavLinks
              label="Project"
              look="tabs"
              links={[
                { label: "Overview", href: base, match: "exact" },
                { label: "Board", href: `${base}/board`, match: "prefix" },
                { label: "Time", href: `${base}/time`, match: "prefix" },
                { label: "Changes", href: `${base}/changes`, match: "prefix", count: summary?.openRequests ?? 0 },
              ]}
            />
          </div>
        )}
      </header>
      {children}
    </>
  );
}

const staffOf = ({ members }: Awaited<ReturnType<typeof loadTeam>>) =>
  members.flatMap(({ id, name, role, isActive }) => (role !== "client" && isActive ? [{ id, name }] : []));
