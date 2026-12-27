import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { formatWeekday } from "@/domain/dates";
import { formatHours } from "@/domain/duration";
import { pageQuery } from "@/domain/schemas";
import { DeleteEntry } from "@/features/time/delete-entry";
import { OpenLogTime } from "@/features/time/open-log-time";
import { loadOverview, loadTasks } from "@/server/page";
import { listTime } from "@/server/services/time";
import { mayChange, requireStaffPage } from "@/server/session";

export const metadata: Metadata = { title: "Time" };

type Props = { params: Promise<{ slug: string; projectId: string }>; searchParams: Promise<{ cursor?: string; log?: string }> };

export default async function TimePage({ params, searchParams }: Props) {
  const { slug, projectId } = await params;
  const { cursor, log } = await searchParams;
  const context = await requireStaffPage(slug);
  const { actor } = context;
  const { project, items } = await loadOverview(slug, projectId);
  const base = `/w/${slug}/projects/${projectId}`;
  if (!project.scopeAgreedAt) redirect(base);
  const page = await listTime(actor, { projectId }, pageQuery.parse({ cursor }));
  const days = [...Map.groupBy(page.items, (entry) => entry.spentOn)];
  const canLog = project.archivedAt === null && mayChange(context, "time:log");
  const canDelete = (membershipId: string) => canLog && (membershipId === actor.membershipId || mayChange(context, "time:delete_any"));
  return (
    <div className="max-w-4xl">
      {log === "1" && canLog && <OpenLogTime slug={slug} items={items} tasks={await loadTasks(slug, projectId)} returnTo={`${base}/time`} />}
      {days.length === 0 ? (
        <div className="rounded-xl bg-surface px-6 py-14 text-center ring-1 ring-line">
          <p className="text-lg font-medium">No time logged {cursor ? "before this" : "yet"}</p>
          {!cursor && canLog && <p className="mt-1 text-ink-2">Press L anywhere in this project to log your first hours.</p>}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl bg-surface ring-1 ring-line">
          {days.map(([day, entries]) => (
            <section key={day} aria-labelledby={`day-${day}`} className="border-b border-line last:border-b-0">
              <h2 id={`day-${day}`} className="flex justify-between bg-sunken/60 px-4 py-1.5 text-sm sm:px-5">
                {formatWeekday(day)}
                <span>{formatHours(entries.reduce((sum, entry) => sum + entry.minutes, 0))}</span>
              </h2>
              <ul>
                {entries.map((entry) => (
                  <li key={entry.id} className="group flex items-center gap-4 border-t border-line px-4 py-2 first:border-t-0 sm:px-5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{entry.taskTitle}</p>
                      <p className="truncate text-sm text-ink-3">
                        <span className="sm:hidden">{entry.personName}, </span>
                        {entry.scopeTitle}
                        {entry.note && `: ${entry.note}`}
                      </p>
                    </div>
                    <p className="hidden w-32 truncate text-ink-2 sm:block">{entry.personName}</p>
                    <p className="w-16 text-right font-medium">{formatHours(entry.minutes)}</p>
                    <div className="w-8">{canDelete(entry.membershipId) && <DeleteEntry slug={slug} timeEntryId={entry.id} label={`Delete ${formatHours(entry.minutes)} on ${entry.taskTitle}`} />}</div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      {(cursor || page.nextCursor) && (
        <nav aria-label="Pages" className="mt-4 flex justify-between">
          {cursor ? <Link href={`${base}/time`} className="underline underline-offset-4">Back to newest</Link> : <span />}
          {page.nextCursor && <Link href={`${base}/time?cursor=${page.nextCursor}`} className="underline underline-offset-4">Older entries</Link>}
        </nav>
      )}
    </div>
  );
}
