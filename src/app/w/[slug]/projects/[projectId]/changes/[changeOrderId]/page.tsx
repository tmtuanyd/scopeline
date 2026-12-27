import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AuditTrail } from "@/components/audit-trail";
import { can } from "@/domain/permissions";
import { ReadOnlyWhenPaused } from "@/features/billing/pause-notice";
import { DraftEditor } from "@/features/changes/draft-editor";
import { Terms } from "@/features/changes/terms";
import { VersionActions } from "@/features/changes/version-actions";
import { idParam, loadOverview, orNotFound } from "@/server/page";
import { getChangeOrder } from "@/server/services/change-orders";
import { requireStaffPage } from "@/server/session";

export const metadata: Metadata = { title: "Change order" };

type Props = { params: Promise<{ slug: string; projectId: string; changeOrderId: string }> };

export default async function ChangeOrderPage({ params }: Props) {
  const { slug, projectId, changeOrderId } = await params;
  const { actor, workspace } = await requireStaffPage(slug);
  const { items, project } = await loadOverview(slug, projectId);
  const { order, audit } = await orNotFound(getChangeOrder(actor, idParam(changeOrderId)));
  if (order.projectId !== projectId) notFound();
  const { current, versions } = order;
  const titles = Object.fromEntries(items.map((item) => [item.id, item.title]));
  const canSend = can(actor.role, "change_order:send");
  return (
    <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="grid min-w-0 content-start gap-6">
        <Link href={`/w/${slug}/projects/${projectId}/changes`} className="justify-self-start text-sm text-ink-2 underline decoration-line-strong underline-offset-4 hover:text-ink">
          All changes
        </Link>
        <ReadOnlyWhenPaused workspace={workspace}>
        {current.status === "draft" ? (
          <DraftEditor
            key={current.id}
            slug={slug}
            number={order.number}
            version={current}
            currency={workspace.currency}
            items={items.map(({ id, title, priceMinor, budgetMinutes }) => ({ id, title, priceMinor, budgetMinutes }))}
            canSend={canSend}
            clientName={project.clientName}
            listPath={`/w/${slug}/projects/${projectId}/changes`}
          />
        ) : (
          <>
            <Terms number={order.number} version={current} titles={titles} currency={workspace.currency} />
            <VersionActions slug={slug} changeOrderId={order.id} versionId={current.id} status={current.status} canSend={canSend} clientName={project.clientName} />
          </>
        )}
        </ReadOnlyWhenPaused>
        {versions.length > 1 && (
          <section className="grid gap-3">
            <h2 className="text-lg">Earlier versions</h2>
            {versions.slice(1).map((version) => (
              <Terms key={version.id} number={order.number} version={version} titles={titles} currency={workspace.currency} isPast />
            ))}
          </section>
        )}
      </div>
      <aside>
        <h2 className="mb-3 text-lg">History</h2>
        <AuditTrail entries={audit} />
      </aside>
    </div>
  );
}
