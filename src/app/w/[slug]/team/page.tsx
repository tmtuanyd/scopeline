import type { Metadata } from "next";
import { can } from "@/domain/permissions";
import { InvitePerson } from "@/features/team/invite-person";
import { TeamList } from "@/features/team/team-list";
import { loadTeam } from "@/server/page";
import { listClients } from "@/server/services/projects";
import { requireStaffPage } from "@/server/session";

export const metadata: Metadata = { title: "Team" };

export default async function TeamPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { actor, workspace } = await requireStaffPage(slug);
  const team = await loadTeam(slug);
  const canManage = can(actor.role, "team:manage");
  return (
    <div className="max-w-4xl">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl">Team and clients</h1>
        {canManage && <InvitePerson slug={slug} clients={await listClients(actor)} />}
      </header>
      <TeamList slug={slug} currency={workspace.currency} ownMembershipId={actor.membershipId} members={team.members} invites={team.invites} canManage={canManage} />
    </div>
  );
}
