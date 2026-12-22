import { StatusChip } from "@/components/status-chip";
import { formatDay } from "@/domain/dates";
import { formatHours } from "@/domain/duration";
import { formatMoney } from "@/domain/money";
import type { ChangeOrderVersion } from "@/server/services/change-orders";

type Props = { number: number; version: ChangeOrderVersion; titles: Record<string, string>; currency: string; isPast?: boolean };

/** One version as it stands, for the agency: the client's view plus hours and the internal note. */
export function Terms({ number, version, titles, currency, isPast = false }: Props) {
  const Heading = isPast ? "h3" : "h2";
  return (
    <article className={`rounded-xl bg-surface ring-1 ring-line ${isPast ? "opacity-80" : ""}`}>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-4 sm:px-5">
        <Heading className={isPast ? "text-base" : "text-xl"}>
          {number}. {version.title}
        </Heading>
        <StatusChip status={version.status} />
        <span className="text-sm text-ink-3">Version {version.version}</span>
      </header>
      {version.reason && <p className="max-w-[70ch] px-4 pt-2 leading-relaxed text-ink-2 sm:px-5">{version.reason}</p>}
      <table className="mt-3 w-full">
        <thead className="text-left text-sm text-ink-3">
          <tr>
            <th className="px-4 py-1.5 font-normal sm:px-5">Line</th>
            <th className="py-1.5 text-right font-normal">Hours</th>
            <th className="px-4 py-1.5 text-right font-normal sm:px-5">Price</th>
          </tr>
        </thead>
        <tbody>
          {version.lines.map((line) => (
            <tr key={line.id} className="border-t border-line">
              <td className="px-4 py-2 sm:px-5">
                {line.title}
                <span className="block text-sm text-ink-3">{line.scopeItemId ? `Extends ${titles[line.scopeItemId] ?? "a scope item"}` : "New scope item"}</span>
              </td>
              <td className="py-2 text-right align-top">{formatHours(line.budgetMinutes)}</td>
              <td className="px-4 py-2 text-right align-top sm:px-5">{formatMoney(line.priceMinor, currency)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t-2 border-ink font-semibold">
          <tr>
            <td className="px-4 py-2 sm:px-5">Total</td>
            <td className="py-2 text-right">{formatHours(version.total.budgetMinutes)}</td>
            <td className="px-4 py-2 text-right sm:px-5">{formatMoney(version.total.priceMinor, currency)}</td>
          </tr>
        </tfoot>
      </table>
      {(version.internalNote || version.decidedAt) && (
        <footer className="grid gap-2 border-t border-line px-4 py-3 text-sm sm:px-5">
          {version.decidedAt && (
            <p>
              <span className="font-medium">
                {version.status === "approved" ? "Approved" : "Declined"} by {version.decidedByName} on {formatDay(version.decidedAt)}.
              </span>{" "}
              {version.decisionNote && <span className="text-ink-2">“{version.decisionNote}”</span>}
            </p>
          )}
          {version.internalNote && <p className="text-ink-2">Internal note: {version.internalNote}</p>}
        </footer>
      )}
    </article>
  );
}
