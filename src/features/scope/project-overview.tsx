import Link from "next/link";
import type { ReactNode } from "react";
import { formatHours, formatHoursRounded } from "@/domain/duration";
import { assessScope, needsAttention } from "@/domain/forecast";
import { TASK_STATUS_LABEL } from "@/domain/labels";
import { formatMoney } from "@/domain/money";
import type { Finance, ProjectOverview } from "@/server/services/projects";
import type { TaskCard } from "@/server/services/tasks";
import { DraftForOverrun } from "@/features/changes/draft-for-overrun";
import { ArchiveProject } from "./archive-project";
import { ScopeLanes } from "./scope-lanes";

type Props = { slug: string; currency: string; overview: ProjectOverview; tasks: TaskCard[]; canArchive: boolean; canDraft: boolean; openItemId: string | null; activity: ReactNode };

export function ProjectOverviewView({ slug, currency, overview, tasks, canArchive, canDraft, openItemId, activity }: Props) {
  const { project, items, outlook, approvedChanges, finance } = overview;
  const isOpen = project.archivedAt === null;
  const tasksByItem = Map.groupBy(tasks, (task) => task.scopeItemId);
  const priceMinor = items.reduce((sum, item) => sum + item.priceMinor, 0);
  return (
    <div className="grid gap-x-8 gap-y-6 xl:grid-cols-[minmax(0,1fr)_17rem]">
      <section aria-labelledby="scope-heading" className="min-w-0">
        <Headline outlook={outlook} />
        <ScopeLanes
          openId={openItemId}
          label="Hours used and forecast against the agreed budget of each scope item"
          items={items.map((item) => ({
            id: item.id,
            title: item.title,
            budgetMinutes: item.budgetMinutes,
            loggedMinutes: item.loggedMinutes,
            estimateByStatus: item.estimateByStatus,
            isAddition: item.changedByVersionId !== null,
            detail: (
              <ItemDetail tasks={tasksByItem.get(item.id) ?? []} price={formatMoney(item.priceMinor, currency)}>
                {canDraft && isOpen && needsAttention(assessScope(item).health) && <DraftForOverrun slug={slug} projectId={project.id} scopeItemId={item.id} />}
              </ItemDetail>
            ),
          }))}
        />
        <p className="mt-3 max-w-[75ch] text-sm leading-relaxed text-ink-3">
          Work done counts finished tasks in full and started ones by half, weighted by their estimates. Once a fifth of an item is done, its forecast is the hours logged divided by the share of work done. An item is flagged when the forecast passes the budget by more than 5%.
        </p>
      </section>
      <aside className="grid content-start gap-6 sm:grid-cols-2 xl:grid-cols-1">
        <section>
          <h2 className="mb-2 text-lg">Agreement</h2>
          <dl className="grid gap-1.5">
            <Row term="First agreed" value={formatMoney(priceMinor - approvedChanges.priceMinor, currency)} />
            <Row
              term={
                <>
                  <span className="mr-1.5 inline-block size-2 rounded-[2px] bg-mark ring-1 ring-ink/30" aria-hidden="true" />
                  {approvedChanges.count === 1 ? "1 change order" : `${approvedChanges.count} change orders`}
                </>
              }
              value={approvedChanges.priceMinor === 0 ? "None" : `+${formatMoney(approvedChanges.priceMinor, currency)}`}
            />
            <Row term="Price now" value={formatMoney(priceMinor, currency)} isTotal />
          </dl>
        </section>
        <MarginSection slug={slug} finance={finance} currency={currency} />
        <section className="sm:col-span-2 xl:col-span-1">
          <h2 className="mb-3 text-lg">Activity</h2>
          {activity}
        </section>
        {canArchive && isOpen && (
          <div className="-ml-2.5">
            <ArchiveProject slug={slug} projectId={project.id} />
          </div>
        )}
      </aside>
    </div>
  );
}

function Headline({ outlook }: { outlook: ProjectOverview["outlook"] }) {
  const gap = outlook.expectedMinutes - outlook.budgetMinutes;
  const verdict = gap > 0 ? `${formatHoursRounded(gap)} past` : `${formatHoursRounded(-gap)} inside`;
  return (
    <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
      <h2 id="scope-heading" className="text-xl">
        Heading for {formatHoursRounded(outlook.expectedMinutes)}, {verdict} the {formatHoursRounded(outlook.budgetMinutes)} agreed
      </h2>
      <p className="text-ink-2">
        {Math.round(outlook.progress * 100)}% done, {formatHoursRounded(outlook.loggedMinutes)} logged
      </p>
    </div>
  );
}

function ItemDetail({ tasks, price, children }: { tasks: TaskCard[]; price: string; children: ReactNode }) {
  return (
    <div className="grid gap-3">
      {tasks.length > 0 && (
        <table className="w-full max-w-2xl text-sm">
          <caption className="sr-only">Tasks on this item</caption>
          <thead className="text-left text-ink-3">
            <tr>
              <th className="py-1 font-normal">Task</th>
              <th className="py-1 font-normal">Status</th>
              <th className="py-1 text-right font-normal">Logged</th>
              <th className="py-1 pl-3 text-right font-normal">Estimate</th>
            </tr>
          </thead>
          <tbody>
            {tasks.map((task) => (
              <tr key={task.id} className="border-t border-line">
                <td className="py-1.5 pr-3">{task.title}</td>
                <td className="py-1.5 pr-3 whitespace-nowrap text-ink-2">{TASK_STATUS_LABEL[task.status]}</td>
                <td className={`py-1.5 text-right whitespace-nowrap ${task.loggedMinutes > task.estimateMinutes ? "font-medium text-over-text" : ""}`}>{formatHours(task.loggedMinutes)}</td>
                <td className="py-1.5 pl-3 text-right whitespace-nowrap">{formatHours(task.estimateMinutes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-ink-2">Sold for {price}</p>
        {children}
      </div>
    </div>
  );
}

function MarginSection({ slug, finance, currency }: { slug: string; finance: Finance; currency: string }) {
  if (!finance.visible) {
    if (finance.reason === "role") return null;
    return (
      <section>
        <h2 className="mb-2 text-lg">Margin</h2>
        <p className="text-ink-2">
          Set your team&apos;s cost rates in{" "}
          <Link href={`/w/${slug}/team`} className="underline underline-offset-4">
            Team
          </Link>{" "}
          to see the margin.
        </p>
      </section>
    );
  }
  const { margin, unratedMinutes } = finance;
  const share = margin.priceMinor === 0 ? null : Math.round((margin.expectedMarginMinor / margin.priceMinor) * 100);
  return (
    <section>
      <h2 className="mb-2 text-lg">Margin</h2>
      <dl className="grid gap-1.5">
        <Row term="Cost so far" value={formatMoney(wholeUnits(margin.costSoFarMinor), currency)} />
        <Row term="Cost at finish" value={formatMoney(wholeUnits(margin.expectedCostMinor), currency)} />
        <Row term="Expected margin" value={`${formatMoney(wholeUnits(margin.expectedMarginMinor), currency)}${share === null ? "" : ` (${share}%)`}`} isTotal />
      </dl>
      {unratedMinutes > 0 && <p className="mt-2 text-sm text-over-text">{formatHours(unratedMinutes)} logged by people without a cost rate are missing from the cost so far.</p>}
      <p className="mt-2 text-sm text-ink-3">Only owners see this section.</p>
    </section>
  );
}

/** A forecast in cents would claim a precision it does not have. */
const wholeUnits = (minor: number) => Math.round(minor / 100) * 100;

function Row({ term, value, isTotal = false }: { term: ReactNode; value: string; isTotal?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 ${isTotal ? "border-t border-line pt-1.5 font-semibold" : ""}`}>
      <dt className={isTotal ? "" : "text-ink-2"}>{term}</dt>
      <dd className="whitespace-nowrap">{value}</dd>
    </div>
  );
}
