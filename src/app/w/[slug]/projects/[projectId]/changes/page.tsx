import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { StatusChip } from "@/components/status-chip";
import { formatDay } from "@/domain/dates";
import { formatHours } from "@/domain/duration";
import { formatMoney } from "@/domain/money";
import { NewChangeOrder } from "@/features/changes/new-change-order";
import { RequestCard } from "@/features/changes/request-card";
import { loadOverview } from "@/server/page";
import { listChangeOrders } from "@/server/services/change-orders";
import { listRequests } from "@/server/services/requests";
import { mayChange, requireStaffPage } from "@/server/session";

export const metadata: Metadata = { title: "Changes" };

type Props = { params: Promise<{ slug: string; projectId: string }> };

export default async function ChangesPage({ params }: Props) {
  const { slug, projectId } = await params;
  const context = await requireStaffPage(slug);
  const { actor, workspace } = context;
  const { project, items } = await loadOverview(slug, projectId);
  const base = `/w/${slug}/projects/${projectId}`;
  if (!project.scopeAgreedAt) redirect(base);
  const requests = await listRequests(actor, projectId);
  const orders = await listChangeOrders(actor, projectId);
  const open = requests.filter((request) => request.status === "open");
  const resolved = requests.filter((request) => request.status !== "open");
  const canDraft = project.archivedAt === null && mayChange(context, "change_order:draft");
  return (
    <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <section aria-labelledby="orders" className="lg:order-1">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 id="orders" className="text-xl">Change orders</h2>
          {canDraft && <NewChangeOrder slug={slug} projectId={projectId} />}
        </div>
        {orders.length === 0 ? (
          <p className="rounded-xl bg-surface px-5 py-10 text-center text-ink-2 ring-1 ring-line">No change orders. When a request goes past the agreed scope, price it here and send it to your client.</p>
        ) : (
          <ul className="overflow-hidden rounded-xl bg-surface ring-1 ring-line">
            {orders.map(({ id, number, current }) => (
              <li key={id} className="relative grid grid-cols-[1fr_auto] items-center gap-x-6 gap-y-0.5 border-b border-line px-4 py-3 last:border-b-0 hover:bg-hover sm:px-5">
                <h3 className="truncate text-base">
                  <Link href={`${base}/changes/${id}`} className="after:absolute after:inset-0">
                    {number}. {current.title}
                  </Link>
                </h3>
                <p className="text-right font-medium">{current.lines.length > 0 ? `+${formatMoney(current.total.priceMinor, workspace.currency)}` : "Not priced"}</p>
                <p className="flex items-center gap-2 text-sm text-ink-3">
                  <StatusChip status={current.status} />
                  {current.version > 1 && `Version ${current.version}`}
                </p>
                <p className="text-right text-sm text-ink-3">{current.lines.length > 0 && `+${formatHours(current.total.budgetMinutes)}`}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="requests" className="lg:order-2">
        <h2 id="requests" className="mb-3 flex h-9 items-center text-xl">Client requests</h2>
        {open.length === 0 && <p className="text-ink-2">Nothing new from {project.clientName}.</p>}
        <ul className="grid gap-3">
          {open.map((request) => (
            <li key={request.id}>
              <RequestCard slug={slug} request={request} items={items} canResolve={canDraft} />
            </li>
          ))}
        </ul>
        {resolved.length > 0 && (
          <>
            <h3 className="mt-6 mb-2 text-base">Dealt with</h3>
            <ul className="grid gap-2">
              {resolved.map((request) => (
                <li key={request.id} className="text-sm">
                  <p>{request.title}</p>
                  <p className="text-ink-3">
                    {formatDay(request.createdAt)}, {request.changeOrderId ? <Link className="underline underline-offset-4" href={`${base}/changes/${request.changeOrderId}`}>became a change order</Link> : "part of the scope"}
                  </p>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
