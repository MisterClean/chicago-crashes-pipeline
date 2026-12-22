"use client";
import { useMemo, useState } from "react";
import type { LocationReportResponse } from "@/lib/api";
import { CITYWIDE_REPORTING } from "@/lib/compare";
import { day, num } from "@/lib/format";
import type { Period } from "@/lib/periods";
import { Choice, Section } from "./ui";

const METRICS = [
  { id: "severe", label: "Killed or seriously injured", noun: "people killed or seriously injured", one: "person killed or seriously injured" },
  { id: "injuries", label: "All people hurt", noun: "people hurt or killed", one: "person hurt or killed" },
  { id: "walk_bike_hurt", label: "Hurt walking or biking", noun: "people hurt walking or biking", one: "person hurt walking or biking" },
  { id: "crashes", label: "All crashes", noun: "crashes", one: "crash" },
] as const;
type Metric = (typeof METRICS)[number]["id"];
interface Bar { key: string; label: string; tick: string; value: number; before: number | null; selected: boolean; partial: boolean; killed: number; }

const YEAR = 52;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length ? (sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2) : 0;
}

function niceMax(value: number): number {
  if (value <= 4) return 4;
  const size = 10 ** Math.floor(Math.log10(value));
  return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((m) => m * size).find((m) => m >= value && Number.isInteger(m / 2)) ?? 10 * size;
}

/** Axis labels with room to be read: none hang off the end or touch the one before. */
function labelled(ticks: string[]): { at: number; text: string }[] {
  const gap = ticks.length * 0.035;
  return ticks.reduce<{ at: number; text: string }[]>((kept, text, at) => {
    if (!text || at > ticks.length - gap) return kept;
    const crowdsFirst = kept.length === 1 && at - kept[0].at < gap;
    return [...(crowdsFirst ? [] : kept), { at, text }];
  }, []);
}

export function Trend({ report, period }: { report: LocationReportResponse; period: Period }) {
  const [metric, setMetric] = useState<Metric>("injuries");
  const [active, setActive] = useState<number | null>(null);
  const weekly = report.weekly_trends.length > 0;

  const bars = useMemo<Bar[]>(() => {
    const read = (p: { crashes: number; injuries: number; fatalities: number; serious?: number; walk_bike_hurt?: number }) =>
      metric === "severe" ? p.fatalities + (p.serious ?? 0) : p[metric] ?? 0;
    if (!weekly) {
      // An open-ended report can start years before this area's first record.
      const first = report.monthly_trends.findIndex((m) => m.crashes > 0);
      return report.monthly_trends.slice(Math.max(0, first)).map((m, i) => {
        const date = new Date(`${m.month}-01T00:00:00Z`);
        const label = date.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
        return { key: m.month, label: m.partial ? `${label} (partial)` : label, tick: i === 0 || m.month.endsWith("-01") ? m.month.slice(0, 4) : "", value: read(m), before: null, selected: m.month >= CITYWIDE_REPORTING.slice(0, 7), partial: m.partial, killed: m.fatalities };
      });
    }
    // The server sends an extra year ahead of the chart, for last year's value.
    return report.weekly_trends.slice(YEAR).map((w, i, shown) => {
      const month = (value: string) => value.slice(0, 7);
      const newMonth = i > 0 && month(shown[i - 1].end_date) !== month(w.end_date);
      return {
        key: w.end_date, label: `${day(w.start_date, false)} – ${day(w.end_date)}`,
        tick: newMonth ? w.end_date.slice(5, 7) === "01" ? w.end_date.slice(0, 4) : new Date(`${w.end_date}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }) : "",
        value: read(w), before: read(report.weekly_trends[i]), selected: w.end_date >= period.start, partial: false, killed: w.fatalities,
      };
    });
  }, [report, metric, weekly, period.start]);

  if (!bars.length) return null;
  const { noun, one } = METRICS.find((m) => m.id === metric)!;
  const incomplete = !weekly && bars.some((b) => !b.selected);
  const middle = median(bars.filter((b) => !b.partial && (weekly || b.selected)).map((b) => b.value));
  const typical = middle >= 10 ? Math.round(middle) : middle;
  const ticks = labelled(bars.map((b) => b.tick));
  const max = niceMax(Math.max(...bars.map((b) => b.value)));
  const unit = weekly ? "week" : "month";
  const everySelected = bars.every((b) => b.selected);
  const shown = active !== null ? bars[active] : bars[bars.length - 1];
  const crowded = bars.length > 60;

  return (
    <Section title={weekly ? "Week by week" : "Month by month"}
      intro={weekly && !everySelected ? "The dark bars are the dates in this report. Earlier weeks are there for context." : undefined}
      controls={<div><label className="flex items-center gap-2 text-[15px]">Show
        <select className="field no-print" value={metric} onChange={(event) => setMetric(event.target.value as Metric)}>{METRICS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label></div>}>
      <p className="mb-3 min-h-6" aria-live="polite">
        <strong className="font-semibold">{num(shown.value)}</strong> {shown.value === 1 ? one : noun}, {shown.label}.{" "}
        <span className="text-muted">
          {shown.before !== null && <>Same week a year earlier: {num(shown.before)}. </>}
          {shown.killed > 0 && metric !== "crashes" && <>Includes {num(shown.killed)} killed. </>}
        </span>
      </p>
      <div className="flex gap-3">
        <div className="relative h-56 w-9 shrink-0 text-right text-sm tabular-nums text-muted" aria-hidden>
          {[0, 0.5, 1].map((f) => <span key={f} className="absolute right-0 translate-y-1/2" style={{ bottom: `${f * 100}%` }}>{num(max * f)}</span>)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative h-56" onMouseLeave={() => setActive(null)}>
            {[0.5, 1].map((f) => <span key={f} className="absolute inset-x-0 border-t border-rule" style={{ bottom: `${f * 100}%` }} />)}
            <div role="group" aria-label={`${noun} by ${unit}. Use the arrow keys to move between bars.`} className={`absolute inset-0 flex items-end border-b border-strong ${crowded ? "gap-px" : "gap-[2px]"}`}>
              {bars.map((bar, i) => (
                <button key={bar.key} type="button" tabIndex={i === (active ?? bars.length - 1) ? 0 : -1} aria-label={`${bar.label}: ${num(bar.value)} ${noun}`}
                  className="group relative h-full min-w-0 flex-1 focus-visible:z-10" onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)} onClick={() => setActive(i)}
                  onKeyDown={(event) => {
                    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
                    if (!step) return;
                    event.preventDefault();
                    (event.currentTarget.parentElement?.children[i + step] as HTMLElement | undefined)?.focus();
                  }}>
                  <span className={`absolute inset-x-0 bottom-0 mx-auto max-w-6 rounded-t-[3px] ${bar.selected ? (active === i ? "bg-ink" : "bg-bar") : active === i ? "bg-ink" : "bg-none opacity-60"} ${bar.partial ? "opacity-50" : ""}`}
                    style={{ height: `${(100 * bar.value) / max}%` }} />
                </button>
              ))}
            </div>
            <span className="pointer-events-none absolute inset-x-0 border-t-[1.5px] border-dashed border-muted" style={{ bottom: `${(100 * typical) / max}%` }} />
          </div>
          <div className="relative mt-1 h-5 text-sm text-muted" aria-hidden>
            {ticks.map(({ at, text }, i) => <span key={at} className={`absolute ${i % 3 ? "hidden sm:inline" : ""}`} style={{ left: `${(100 * at) / bars.length}%` }}>{text}</span>)}
          </div>
        </div>
      </div>
      <p className="mt-3 text-[15px] text-muted">
        Dashed line: the middle {unit}, {num(typical)}.{" "}
        {incomplete && "Lighter bars, before September 2017, are incomplete and left out of it. "}
        {weekly && metric !== "crashes" && typical < 5 && "At this size, a week with one or two more is common and doesn’t show a trend."}
      </p>
    </Section>
  );
}
