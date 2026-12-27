import type { Metadata } from "next";
import Link from "next/link";
import { AuditTrail } from "@/components/audit-trail";
import { formatDay } from "@/domain/dates";
import { formatMoney } from "@/domain/money";
import { ReadOnlyWhenPaused } from "@/features/billing/pause-notice";
import { Decision } from "@/features/portal/decision";
import { PORTAL_STATUS } from "@/features/portal/labels";
import { idParam, orNotFound } from "@/server/page";
import { getPortalChangeOrder } from "@/server/services/portal";
import { requireClientPage } from "@/server/session";

export const metadata: Metadata = { title: "Change order" };

type Props = { params: Promise<{ slug: string; changeOrderId: string }> };

export default async function PortalChangeOrderPage({ params }: Props) {
  const { slug, changeOrderId } = await params;
  const { actor, workspace } = await requireClientPage(slug);
  const { project, order, audit, currentPriceMinor } = await orNotFound(getPortalChangeOrder(actor, idParam(changeOrderId)));
  const { current } = order;
  const money = (minor: number) => formatMoney(minor, workspace.currency);
  return (
    <>
      <Link href={`/portal/${slug}/projects/${project.id}`} className="text-base text-ink-2 underline decoration-line-strong underline-offset-4 hover:text-ink">
        {project.name}
      </Link>
      <article>
        <h1 className="mt-4 text-3xl">{current.title}</h1>
        <p className="mt-2 text-ink-2">
          Change order {order.number}
          {current.version > 1 && `, version ${current.version}`}
          {current.sentAt && `, sent on ${formatDay(current.sentAt)}`}
        </p>
        {current.reason && <p className="mt-6 max-w-[62ch] leading-relaxed whitespace-pre-line">{current.reason}</p>}
        <table className="mt-8 w-full">
          <caption className="sr-only">What this change adds</caption>
          <tbody>
            {current.lines.map((line) => (
              <tr key={line.id} className="border-t border-line align-top">
                <th scope="row" className="py-4 pr-6 text-left font-medium">
                  {line.title}
                  <span className="block text-base font-normal text-ink-3">{line.extendsTitle ? `Added to “${line.extendsTitle}”` : "New item"}</span>
                </th>
                <td className="py-4 text-right">{money(line.priceMinor)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t-2 border-ink">
            <tr className="font-semibold">
              <th scope="row" className="pt-3 text-left">This change</th>
              <td className="pt-3 text-right">{money(current.totalMinor)}</td>
            </tr>
            {current.status === "sent" && (
              <tr className="text-ink-2">
                <th scope="row" className="pt-1 text-left font-normal">Project total if you approve</th>
                <td className="pt-1 text-right whitespace-nowrap">
                  {money(currentPriceMinor + current.totalMinor)} <span className="text-ink-3 max-sm:block">instead of {money(currentPriceMinor)}</span>
                </td>
              </tr>
            )}
          </tfoot>
        </table>
      </article>

      {current.status === "sent" ? (
        <ReadOnlyWhenPaused workspace={workspace}>
          <Decision slug={slug} versionId={current.id} total={money(current.totalMinor)} signer={actor.userName} />
        </ReadOnlyWhenPaused>
      ) : (
        <p className="mt-10 border-l-4 border-ink pl-5">
          <span className="font-semibold">{PORTAL_STATUS[current.status]}</span>
          {current.decidedAt && (
            <span className="block text-ink-2">
              {current.decidedByName}, {formatDay(current.decidedAt)}
              {current.decisionNote && `: “${current.decisionNote}”`}
            </span>
          )}
        </p>
      )}

      <section className="mt-14">
        <h2 className="mb-4 text-xl">History</h2>
        <AuditTrail entries={audit} />
      </section>
    </>
  );
}
