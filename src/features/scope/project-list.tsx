import Link from "next/link";
import { formatDay } from "@/domain/dates";
import { formatHoursRounded } from "@/domain/duration";
import { assessScope, needsAttention, type ScopeHealth } from "@/domain/forecast";
import type { ProjectSummary } from "@/server/services/projects";
import { RestoreProject } from "./archive-project";
import { MiniLanes } from "./scope-lanes";

type Props = { slug: string; projects: ProjectSummary[]; isArchive: boolean; canManage: boolean };

export function ProjectList({ slug, projects, isArchive, canManage }: Props) {
  if (projects.length === 0) {
    return (
      <div className="rounded-xl bg-surface px-6 py-14 text-center ring-1 ring-line">
        <p className="text-lg font-medium">{isArchive ? "No archived projects" : "No projects yet"}</p>
        <p className="mt-1 text-ink-2">
          {isArchive ? "Projects you archive are kept here with all their hours." : canManage ? "Start one, price its scope, and agree it with your client." : "An owner of this workspace can start one."}
        </p>
      </div>
    );
  }
  return (
    <ul className="grid gap-3">
      {projects.map((project) => (
        <li key={project.id} className="relative grid items-center gap-x-8 gap-y-3 rounded-xl bg-surface p-4 ring-1 ring-line transition-shadow hover:ring-line-strong sm:p-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1.6fr)_minmax(0,1fr)]">
          <div className="min-w-0">
            <h2 className="truncate text-lg">
              <Link href={`/w/${slug}/projects/${project.id}`} className="after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-logged">
                {project.name}
              </Link>
            </h2>
            <p className="truncate text-ink-2">
              {project.clientName}
              {project.dueOn && `, due ${formatDay(project.dueOn)}`}
            </p>
          </div>
          <Middle project={project} />
          <div className="lg:text-right">{isArchive ? canManage && <RestoreProject slug={slug} projectId={project.id} /> : <Signals project={project} />}</div>
        </li>
      ))}
    </ul>
  );
}

function Middle({ project }: { project: ProjectSummary }) {
  const { outlook } = project;
  if (!project.scopeAgreedAt) {
    return (
      <p className="text-ink-2">
        Scope is being priced: {project.items.length} {project.items.length === 1 ? "item" : "items"}, {formatHoursRounded(outlook.budgetMinutes)}
      </p>
    );
  }
  return (
    <div className="grid grid-cols-[1fr_auto] items-center gap-5">
      <MiniLanes items={project.items} />
      <p className="whitespace-nowrap text-right">
        <span className="text-lg font-semibold">{formatHoursRounded(outlook.expectedMinutes)}</span>
        <span className="block text-sm text-ink-3">forecast of {formatHoursRounded(outlook.budgetMinutes)}</span>
      </p>
    </div>
  );
}

const PROJECT_VERDICT: Record<ScopeHealth, string> = {
  unplanned: "Not planned yet", on_track: "On track overall", heading_over: "Heading over budget", over: "Over budget", finished: "All work done",
};

function Signals({ project }: { project: ProjectSummary }) {
  if (!project.scopeAgreedAt) return <p className="text-ink-3">Waiting for agreement</p>;
  const flagged = project.items.filter((item) => needsAttention(assessScope(item).health));
  const isBad = needsAttention(project.outlook.health);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 lg:flex-col lg:items-end">
      <p className={isBad ? "font-medium text-over-text" : "font-medium"}>{PROJECT_VERDICT[project.outlook.health]}</p>
      {flagged.length > 0 && (
        <p className="text-sm text-over-text">
          {flagged.length} {flagged.length === 1 ? "item needs" : "items need"} attention
        </p>
      )}
      {(project.openRequests > 0 || project.awaitingClient > 0) && (
        <p className="text-sm text-ink-2">
          {[
            project.openRequests > 0 && `${project.openRequests} new ${project.openRequests === 1 ? "request" : "requests"}`,
            project.awaitingClient > 0 && `${project.awaitingClient} change ${project.awaitingClient === 1 ? "order" : "orders"} with the client`,
          ]
            .filter(Boolean)
            .join(", ")}
        </p>
      )}
    </div>
  );
}
