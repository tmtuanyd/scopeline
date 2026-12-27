import type { Metadata } from "next";
import Link from "next/link";
import { formatDay } from "@/domain/dates";
import { formatMoney } from "@/domain/money";
import { ReadOnlyWhenPaused } from "@/features/billing/pause-notice";
import { RequestForm } from "@/features/portal/request-form";
import { PORTAL_STATUS } from "@/features/portal/labels";
import { idParam, orNotFound } from "@/server/page";
import { getPortalProject, type PortalScopeItem } from "@/server/services/portal";
import { requireClientPage } from "@/server/session";

export const metadata: Metadata = { title: "Project" };

type Props = { params: Promise<{ slug: string; projectId: string }> };

export default async function PortalProjectPage({ params }: Props) {
  const { slug, projectId } = await params;
  const { actor, workspace } = await requireClientPage(slug);
  const { project, items, changeOrders, requests } = await orNotFound(getPortalProject(actor, idParam(projectId)));
  const total = items.reduce((sum, item) => sum + item.priceMinor, 0);
  return (
    <>
      <Link href={`/portal/${slug}`} className="text-base text-ink-2 underline decoration-line-strong underline-offset-4 hover:text-ink">
        All projects
      </Link>
      <h1 className="mt-4 text-3xl">{project.name}</h1>
      <p className="mt-2 text-ink-2">{project.summary}</p>
      {project.dueOn && !project.archivedAt && <p className="mt-1 text-ink-2">Due {formatDay(project.dueOn)}</p>}

      <section className="mt-10">
        <h2 className="text-xl">What we agreed</h2>
        <ul className="mt-2">
          {items.map((item) => (
            <li key={item.id} className="border-t border-line py-4">
              <div className="flex items-baseline justify-between gap-6">
                <h3 className="text-lg font-medium" style={{ fontStretch: "100%" }}>
                  {item.title}
                </h3>
                <p>{formatMoney(item.priceMinor, workspace.currency)}</p>
              </div>
              {item.description && <p className="text-base text-ink-2">{item.description}</p>}
              <p className="text-base text-ink-3">
                {progressOf(item)}
                {item.isAddition && ", changed by a change order you approved"}
              </p>
            </li>
          ))}
        </ul>
        <p className="flex justify-between border-t-2 border-ink pt-3 font-semibold">
          <span>Total</span>
          <span>{formatMoney(total, workspace.currency)}</span>
        </p>
      </section>

      {changeOrders.length > 0 && (
        <section className="mt-12">
          <h2 className="text-xl">Change orders</h2>
          <ul className="mt-2">
            {changeOrders.map((order) => (
              <li key={order.id} className="relative flex flex-wrap items-baseline justify-between gap-x-6 border-t border-line py-4">
                <Link href={`/portal/${slug}/changes/${order.id}`} className="font-medium underline decoration-line-strong underline-offset-4 after:absolute after:inset-0 hover:decoration-ink">
                  {order.current.title}
                </Link>
                <p>{formatMoney(order.current.totalMinor, workspace.currency)}</p>
                <p className={`basis-full text-base ${order.current.status === "sent" ? "font-medium" : "text-ink-3"}`}>{PORTAL_STATUS[order.current.status]}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-12">
        <h2 className="text-xl">Ask for something</h2>
        {project.archivedAt ? <p className="mt-2 text-ink-2">This project is closed.</p> : <ReadOnlyWhenPaused workspace={workspace}><RequestForm slug={slug} projectId={project.id} agencyName={workspace.name} /></ReadOnlyWhenPaused>}
        {requests.length > 0 && (
          <ul className="mt-8">
            {requests.map((request) => (
              <li key={request.id} className="border-t border-line py-3 text-base">
                <p className="font-medium">{request.title}</p>
                <p className="text-ink-3">
                  {formatDay(request.createdAt)}, {request.status === "open" ? "waiting for an answer" : request.status === "in_scope" ? "included in the agreed work" : "being priced as a change order"}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function progressOf(item: PortalScopeItem): string {
  if (item.tasks === 0) return "Not started";
  return item.tasksDone === item.tasks ? "Finished" : `${item.tasksDone} of ${item.tasks} tasks finished`;
}
