import type { Metadata } from "next";
import Link from "next/link";
import { can } from "@/domain/permissions";
import { DecisionList } from "@/features/changes/decision-list";
import { NewProject } from "@/features/scope/new-project";
import { ProjectList } from "@/features/scope/project-list";
import { listClients, listProjects } from "@/server/services/projects";
import { listDecisions } from "@/server/services/requests";
import { loadActiveProjects } from "@/server/page";
import { requireStaffPage } from "@/server/session";

export const metadata: Metadata = { title: "Projects" };

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ show?: string; new?: string }> };

export default async function ProjectsPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const query = await searchParams;
  const { actor, workspace } = await requireStaffPage(slug);
  const isArchive = query.show === "archived";
  const projects = isArchive ? await listProjects(actor, { archived: true }) : await loadActiveProjects(slug);
  const canManage = can(actor.role, "project:manage");
  return (
    <>
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl">{isArchive ? "Archived projects" : "Projects"}</h1>
        {canManage && !isArchive && <NewProject key={query.new} slug={slug} currency={workspace.currency} clients={await listClients(actor)} startOpen={query.new === "1"} />}
      </header>
      {!isArchive && <DecisionList slug={slug} projects={projects} decisions={await listDecisions(actor)} />}
      <ProjectList slug={slug} projects={projects} isArchive={isArchive} canManage={canManage} />
      <p className="mt-6">
        <Link href={isArchive ? `/w/${slug}` : `/w/${slug}?show=archived`} className="text-ink-2 underline decoration-line-strong underline-offset-4 hover:text-ink">
          {isArchive ? "Back to active projects" : "Show archived projects"}
        </Link>
      </p>
    </>
  );
}
