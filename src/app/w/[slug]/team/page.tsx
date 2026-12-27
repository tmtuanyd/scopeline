import type { Metadata } from "next";
import { ReadOnlyWhenPaused } from "@/features/billing/pause-notice";
import { InvitePerson } from "@/features/team/invite-person";
import { TeamList } from "@/features/team/team-list";
import { loadTeam } from "@/server/page";
import { listClients } from "@/server/services/projects";
import { mayChange, requireStaffPage } from "@/server/session";

export const metadata: Metadata = { title: "Team" };

export default async function TeamPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const context = await requireStaffPage(slug);
  const { actor, workspace } = context;
  const team = await loadTeam(slug);
  const canManage = mayChange(context, "team:manage");
  return (
    <div className="max-w-4xl">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl">Team and clients</h1>
        {canManage && <InvitePerson slug={slug} clients={await listClients(actor)} />}
      </header>
      <ReadOnlyWhenPaused workspace={workspace}>
        <TeamList slug={slug} currency={workspace.currency} ownMembershipId={actor.membershipId} members={team.members} invites={team.invites} canManage={canManage} />
      </ReadOnlyWhenPaused>
    </div>
  );
}
