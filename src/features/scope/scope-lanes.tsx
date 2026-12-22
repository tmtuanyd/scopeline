"use client";

import { ChevronRight } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { formatHoursRounded } from "@/domain/duration";
import { assessScope, needsAttention, type ScopeUsage } from "@/domain/forecast";
import { AGREED_AT, explainForecast, laneOf, verdictOf, type Lane, type Segment } from "@/domain/lanes";

export type LaneItem = ScopeUsage & { id: string; title: string; isAddition: boolean; detail: ReactNode };

const COLUMNS = "sm:grid sm:grid-cols-[minmax(0,17rem)_1fr_8.5rem] sm:items-center";

/**
 * The product's signature: one lane per scope item, each scaled to its own budget, so the agreed limit is a
 * single line down the whole project. Whatever is right of the line was never sold.
 */
export function ScopeLanes({ items, label, openId = null }: { items: LaneItem[]; label: string; openId?: string | null }) {
  return (
    <figure aria-label={label} className="rounded-xl bg-surface ring-1 ring-line">
      <figcaption className="flex flex-wrap items-center gap-x-5 gap-y-1.5 px-4 pt-3 text-sm text-ink-2 sm:px-5">
        <Key swatch="bg-logged">Hours logged</Key>
        <Key swatch="hatch-logged">Forecast to finish</Key>
        <Key swatch="hatch-over">Past the agreed line</Key>
        <span className="inline-flex items-center gap-1.5">
          <WorkDoneMark />
          Work done
        </span>
      </figcaption>
      <div className={`hidden pt-2 sm:px-5 ${COLUMNS}`} aria-hidden="true">
        <span />
        <span className="relative h-5">
          <AgreedLabel />
        </span>
      </div>
      <div className="relative h-5 px-4 sm:hidden" aria-hidden="true">
        <span className="relative block h-full">
          <AgreedLabel />
        </span>
      </div>
      <ul className="pb-3">
        {items.map((item) => (
          <LaneRow key={item.id} item={item} startOpen={item.id === openId} />
        ))}
      </ul>
    </figure>
  );
}

function AgreedLabel() {
  return (
    <span className="absolute bottom-0 -translate-x-1/2 rounded-t bg-ink px-1.5 text-xs font-medium leading-5 text-on-ink" style={{ left: `${AGREED_AT}%` }}>
      Agreed
    </span>
  );
}

function Key({ swatch, children }: { swatch: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`h-2.5 w-4 rounded-[2px] ${swatch}`} aria-hidden="true" />
      {children}
    </span>
  );
}

const WorkDoneMark = () => <span className="inline-block size-2.5 rotate-45 bg-ink ring-2 ring-surface" aria-hidden="true" />;

function LaneRow({ item, startOpen }: { item: LaneItem; startOpen: boolean }) {
  const [isOpen, setIsOpen] = useState(startOpen);
  const detailId = useId();
  const outlook = assessScope(item);
  const isFlagged = needsAttention(outlook.health);
  const verdict = verdictOf(item, outlook);
  const forecast = outlook.forecast.method === "none" ? null : outlook.forecast.totalMinutes;
  return (
    <li>
      <button type="button" aria-expanded={isOpen} aria-controls={detailId} onClick={() => setIsOpen(!isOpen)} className="group block w-full text-left hover:bg-hover focus-visible:-outline-offset-2">
        <span className={`block px-4 sm:px-5 ${COLUMNS}`}>
          <span className="flex min-w-0 items-center gap-1.5 pt-2 pr-3 sm:py-2.5">
            <ChevronRight className={`size-3.5 shrink-0 text-ink-3 transition-transform duration-150 ${isOpen ? "rotate-90" : ""}`} aria-hidden="true" />
            <span className="truncate font-medium">{item.title}</span>
            {item.isAddition && <span className="size-2 shrink-0 rounded-[2px] bg-mark ring-1 ring-ink/30" title="Changed by an approved change order" />}
            <Reading className="ml-auto sm:hidden" item={item} forecast={forecast} />
          </span>
          <Track lane={laneOf(item, outlook)} />
          <span className="flex items-baseline justify-between gap-2 pb-2 sm:block sm:py-1 sm:text-right">
            <Reading className="hidden sm:block" item={item} forecast={forecast} />
            <span className={`text-sm ${isFlagged ? "font-medium text-over-text" : "text-ink-3"}`}>{verdict}</span>
          </span>
        </span>
      </button>
      <div id={detailId} hidden={!isOpen} className="border-y border-line bg-sunken/60 px-4 py-4 sm:px-5 sm:pl-10">
        <p className="max-w-[68ch] leading-relaxed">{explainForecast(item, outlook)}</p>
        <div className="mt-3">{item.detail}</div>
      </div>
    </li>
  );
}

function Reading({ item, forecast, className }: { item: LaneItem; forecast: number | null; className: string }) {
  return (
    <span className={`whitespace-nowrap text-base ${className}`}>
      <span className="font-semibold">{formatHoursRounded(forecast ?? item.loggedMinutes)}</span>
      <span className="text-ink-3"> of {formatHoursRounded(item.budgetMinutes)}</span>
    </span>
  );
}

function Track({ lane, isCompact = false }: { lane: Lane; isCompact?: boolean }) {
  return (
    <span className={`relative block self-stretch ${isCompact ? "h-2.5" : "h-7 sm:h-auto"}`} aria-hidden="true">
      <Bar segment={lane.logged} look="bg-logged" />
      <Bar segment={lane.forecast} look={`hatch-logged ${lane.forecastOver.to > lane.forecastOver.from ? "" : "rounded-r-[3px]"}`} />
      <Bar segment={lane.loggedOver} look="bg-over" />
      <Bar segment={lane.forecastOver} look={`hatch-over ${lane.isCut ? "" : "rounded-r-[3px]"}`} />
      <span className="absolute inset-y-0 w-[2px] -translate-x-1/2 bg-ink" style={{ left: `${AGREED_AT}%` }} />
      {lane.workDone !== null && !isCompact && (
        <span className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 bg-ink ring-2 ring-surface transition-[left] duration-500 ease-out" style={{ left: `${lane.workDone}%` }} />
      )}
    </span>
  );
}

function Bar({ segment, look }: { segment: Segment; look: string }) {
  return (
    <span
      className={`absolute top-1/2 h-3.5 max-h-[55%] -translate-y-1/2 transition-[left,width] duration-500 ease-out ${look}`}
      style={{ left: `${segment.from}%`, width: `${Math.max(segment.to - segment.from, 0)}%` }}
    />
  );
}

/** The same chart as a glyph for lists: lanes and the line, no labels. The caller states the verdict in text. */
export function MiniLanes({ items }: { items: ScopeUsage[] }) {
  return (
    <span className="block w-full" aria-hidden="true">
      {items.map((item, index) => (
        <Track key={index} lane={laneOf(item, assessScope(item))} isCompact />
      ))}
    </span>
  );
}
