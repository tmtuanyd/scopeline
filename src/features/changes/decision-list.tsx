import Link from "next/link";
import { formatDay } from "@/domain/dates";
import { assessScope, needsAttention } from "@/domain/forecast";
import { verdictOf } from "@/domain/lanes";
import type { ProjectSummary } from "@/server/services/projects";
import type { Decisions } from "@/server/services/requests";

type Props = { slug: string; projects: ProjectSummary[]; decisions: Decisions };
type Entry = { key: string; href: string; mark: "ask" | "over" | "wait"; title: string; note: string };

const MARKS = { ask: "bg-mark ring-1 ring-ink/30", over: "bg-over", wait: "ring-2 ring-inset ring-line-strong" } as const;

/** The morning question: what needs me? Requests first, then overruns, then what others are sitting on. */
export function DecisionList({ slug, projects, decisions }: Props) {
  const nameOf = new Map(projects.map((project) => [project.id, project.name]));
  const path = (projectId: string) => `/w/${slug}/projects/${projectId}`;
  const entries: Entry[] = [
    ...decisions.requests.map((request): Entry => ({
      key: request.id, mark: "ask", href: `${path(request.projectId)}/changes`, title: request.title, note: `${request.createdByName} asked on ${formatDay(request.createdAt)}. In scope, or a change order?`,
    })),
    ...projects.flatMap((project) =>
      project.items.flatMap((item): Entry[] => {
        const outlook = assessScope(item);
        if (!project.scopeAgreedAt || !needsAttention(outlook.health)) return [];
        return [{ key: item.id, mark: "over", href: `${path(project.id)}?item=${item.id}`, title: item.title, note: `${verdictOf(item, outlook)}. ${project.name}` }];
      }),
    ),
    ...decisions.waiting.map((order): Entry => ({
      key: order.changeOrderId, mark: "wait", href: `${path(order.projectId)}/changes/${order.changeOrderId}`, title: order.title,
      note: `With ${order.clientName}${order.sentAt ? ` since ${formatDay(order.sentAt)}` : ""}. ${nameOf.get(order.projectId) ?? ""}`,
    })),
  ];
  if (entries.length === 0) return null;
  return (
    <section aria-labelledby="attention" className="mb-8">
      <h2 id="attention" className="mb-2 text-lg">Needs a decision</h2>
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-x-10 border-t border-line md:grid-cols-2">
        {entries.map((entry) => (
          <li key={entry.key} className="border-b border-line">
            <Link href={entry.href} className="-mx-2 flex items-start gap-3 rounded-md px-2 py-2.5 hover:bg-hover">
              <span className={`mt-1.5 size-2.5 shrink-0 rounded-[2px] ${MARKS[entry.mark]}`} aria-hidden="true" />
              <span className="min-w-0">
                <span className="block truncate font-medium">{entry.title}</span>
                <span className="block truncate text-sm text-ink-3">{entry.note}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
