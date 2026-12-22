import { formatDay } from "@/domain/dates";
import { describeEvent } from "@/domain/labels";

export type AuditEntry = { id: number; action: string; actorName: string; detail: Record<string, string | number>; createdAt: Date };

export function AuditTrail({ entries }: { entries: AuditEntry[] }) {
  if (entries.length === 0) return <p className="text-ink-3">Nothing has happened here yet.</p>;
  return (
    <ol className="relative grid gap-3 border-l border-line pl-4">
      {entries.map((entry) => (
        <li key={entry.id} className="relative text-sm leading-snug">
          <span className="absolute top-1.5 -left-[1.21rem] size-1.5 rounded-full bg-line-strong" aria-hidden="true" />
          <span className="font-medium">{entry.actorName}</span> <span className="text-ink-2">{describeEvent(entry.action, entry.detail)}</span>
          <time dateTime={entry.createdAt.toISOString()} className="block text-ink-3">
            {formatDay(entry.createdAt)}
          </time>
        </li>
      ))}
    </ol>
  );
}
