import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthCard } from "@/features/auth/auth-card";
import { CreateWorkspace } from "@/features/auth/create-workspace";
import { memberships } from "@/server/db/schema";
import { findContexts, getSessionUser, homeOf } from "@/server/session";

export const metadata: Metadata = { title: "Your workspaces" };

export default async function StartPage({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  const contexts = await findContexts(eq(memberships.userId, user.id));
  const isCreating = contexts.length === 0 || (await searchParams).new === "1";
  const [only] = contexts;
  if (contexts.length === 1 && only && !isCreating) redirect(homeOf(only));
  if (isCreating) {
    return (
      <AuthCard title="Create a workspace" lead="It holds your projects, your team and your clients.">
        <CreateWorkspace />
      </AuthCard>
    );
  }
  return (
    <AuthCard title="Your workspaces">
      <ul className="overflow-hidden rounded-xl bg-surface ring-1 ring-line">
        {contexts.map((context) => (
          <li key={context.workspace.id} className="border-b border-line last:border-b-0">
            <Link href={homeOf(context)} className="block px-4 py-3 font-medium hover:bg-hover">
              {context.workspace.name}
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-4">
        <Link href="/start?new=1" className="underline underline-offset-4">
          Create another workspace
        </Link>
      </p>
    </AuthCard>
  );
}
