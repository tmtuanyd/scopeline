import type { Metadata } from "next";
import { ButtonLink } from "@/components/button";
import { AcceptInvite } from "@/features/auth/accept-invite";
import { AuthCard } from "@/features/auth/auth-card";
import { AuthForm } from "@/features/auth/auth-form";
import { previewInvite } from "@/server/services/team";
import { getSessionUser } from "@/server/session";

export const metadata: Metadata = { title: "Invite", referrer: "no-referrer", robots: { index: false } };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const invite = await previewInvite(token);
  if (!invite) {
    return (
      <AuthCard title="This invite no longer works" lead="It has expired, was cancelled or was already used. Ask the person who sent it for a new one.">
        <ButtonLink href="/">Go to the start page</ButtonLink>
      </AuthCard>
    );
  }
  const user = await getSessionUser();
  const lead = `${invite.workspaceName} invited ${invite.email} ${invite.role === "client" ? "to their client portal" : "to join their team"}.`;
  if (user?.email.toLowerCase() === invite.email) {
    return (
      <AuthCard title={`Join ${invite.workspaceName}`} lead={lead}>
        <AcceptInvite token={token} />
      </AuthCard>
    );
  }
  return (
    <AuthCard title={`Join ${invite.workspaceName}`} lead={user ? `${lead} You are signed in as ${user.email}, so this will switch accounts.` : lead}>
      <AuthForm mode="sign-up" next={`/invite/${token}`} email={invite.email} />
    </AuthCard>
  );
}
