import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Board } from "@/features/board/board";
import { loadOverview, loadTasks, loadTeam } from "@/server/page";
import { mayChange, requireStaffPage } from "@/server/session";

export const metadata: Metadata = { title: "Board" };

type Props = { params: Promise<{ slug: string; projectId: string }> };

export default async function BoardPage({ params }: Props) {
  const { slug, projectId } = await params;
  const context = await requireStaffPage(slug);
  const { project, items } = await loadOverview(slug, projectId);
  if (!project.scopeAgreedAt) redirect(`/w/${slug}/projects/${projectId}`);
  const { members } = await loadTeam(slug);
  return (
    <Board
      slug={slug}
      projectId={projectId}
      tasks={await loadTasks(slug, projectId)}
      items={items.map(({ id, title, budgetMinutes, loggedMinutes }) => ({ id, title, budgetMinutes, loggedMinutes }))}
      members={members.flatMap(({ id, name, role, isActive }) => (role !== "client" && isActive ? [{ id, name }] : []))}
      canEdit={mayChange(context, "task:manage") && project.archivedAt === null}
    />
  );
}
