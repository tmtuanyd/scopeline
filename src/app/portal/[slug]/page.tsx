import type { Metadata } from "next";
import Link from "next/link";
import { ButtonLink } from "@/components/button";
import { formatDay } from "@/domain/dates";
import { formatMoney } from "@/domain/money";
import { getPortalHome } from "@/server/services/portal";
import { requireClientPage } from "@/server/session";

export const metadata: Metadata = { title: "Your projects" };

export default async function PortalHomePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { actor, workspace } = await requireClientPage(slug);
  const { clientName, projects, waiting } = await getPortalHome(actor);
  return (
    <>
      <h1 className="text-3xl">{clientName}</h1>
      {waiting.map((order) => (
        <article key={order.id} aria-labelledby={order.id} className="mt-8 border-l-4 border-mark pl-5">
          <h2 id={order.id} className="text-xl">{order.current.title}</h2>
          <p className="mt-1 text-ink-2">
            {workspace.name} asks for your decision on a change order of {formatMoney(order.current.totalMinor, workspace.currency)}
            {order.current.sentAt && `, sent on ${formatDay(order.current.sentAt)}`}.
          </p>
          <ButtonLink href={`/portal/${slug}/changes/${order.id}`} variant="primary" className="mt-4" aria-describedby={order.id}>
            Read and decide
          </ButtonLink>
        </article>
      ))}
      <section className="mt-12">
        <h2 className="text-xl">Projects</h2>
        {projects.length === 0 ? (
          <p className="mt-3 text-ink-2">Your projects appear here once you and {workspace.name} have agreed on the scope.</p>
        ) : (
          <ul className="mt-2">
            {projects.map((project) => (
              <li key={project.id} className="relative border-t border-line py-5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-6">
                  <h3 className="text-lg">
                    <Link href={`/portal/${slug}/projects/${project.id}`} className="underline decoration-line-strong underline-offset-4 after:absolute after:inset-0 hover:decoration-ink">
                      {project.name}
                    </Link>
                  </h3>
                  <p className="font-medium">{formatMoney(project.priceMinor, workspace.currency)}</p>
                </div>
                <p className="mt-1 text-ink-2">{project.summary}</p>
                <p className="mt-1 text-base text-ink-3">
                  {project.archivedAt ? "Closed" : `${project.tasksDone} of ${project.tasks} tasks finished`}
                  {project.dueOn && !project.archivedAt && `, due ${formatDay(project.dueOn)}`}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
