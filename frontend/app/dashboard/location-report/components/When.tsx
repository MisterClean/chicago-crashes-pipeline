"use client";
import { useRef, useState } from "react";
import type { HourDayCount } from "@/lib/api";
import { classBreaks, rampFor } from "@/lib/compare";
import { hourLabel, num, percent } from "@/lib/format";
import { palette, useDark } from "@/lib/palette";
import { Section } from "./ui";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const MODES = { crashes: "All crashes", injury_crashes: "Crashes with an injury", severe_crashes: "Fatal and serious crashes", walk_bike_crashes: "Walking and biking crashes" } as const;
type Mode = keyof typeof MODES;

/** School arrival and dismissal: Monday to Friday, 7–9 am and 2–4 pm. */
const schoolRun = (cell: HourDayCount) => cell.day < 5 && [7, 8, 14, 15].includes(cell.hour);

export function When({ data }: { data: HourDayCount[] }) {
  const [mode, setMode] = useState<Mode>("crashes");
  const [active, setActive] = useState<number | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const colors = palette(useDark());
  const cells = new Map(data.map((cell) => [cell.day * 24 + cell.hour, cell[mode]]));
  const total = data.reduce((sum, cell) => sum + cell[mode], 0);
  const breaks = classBreaks([...cells.values()]);
  const ramp = rampFor(breaks, colors.ramp);
  const color = (value: number) => (value ? ramp[breaks.filter((b) => b <= value).length - 1] : "var(--panel)");
  const range = (hour: number) => `${hourLabel(hour)} to ${hourLabel(hour + 1)}`;
  // Three-hour blocks are steadier than single hours in a small area.
  const blocks = DAYS.flatMap((_, d) => HOURS.slice(0, 22).map((h) => ({ d, h, n: [0, 1, 2].reduce((sum, i) => sum + (cells.get(d * 24 + h + i) ?? 0), 0) })));
  const peak = blocks.reduce((best, block) => (block.n > best.n ? block : best), blocks[0]);
  const school = data.filter(schoolRun).reduce((sum, cell) => sum + cell[mode], 0);
  const focus = active ?? 0;

  return (
    <Section title="When it happens" controls={
      <select aria-label="Crashes to show by hour" className="field no-print" value={mode} onChange={(event) => setMode(event.target.value as Mode)}>
        {Object.entries(MODES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>}>
      <div className="overflow-x-auto pb-1">
        <div ref={grid} role="grid" aria-label={`${MODES[mode]} by weekday and hour, Chicago time`} className="min-w-[320px]" onMouseLeave={() => setActive(null)}>
          {DAYS.map((name, d) => (
            <div role="row" key={name} className="mb-[2px] flex items-center gap-[2px]">
              <span role="rowheader" className="w-10 shrink-0 text-sm text-muted">{name.slice(0, 3)}</span>
              {HOURS.map((h) => {
                const index = d * 24 + h;
                const value = cells.get(index) ?? 0;
                return <span role="gridcell" key={h} data-cell={index} tabIndex={index === focus ? 0 : -1} aria-label={`${name}, ${range(h)}: ${num(value)}`}
                  className={`h-7 min-w-0 flex-1 rounded-sm ${active === index ? "outline outline-2 outline-ink" : ""}`} style={{ background: color(value) }}
                  onMouseEnter={() => setActive(index)} onFocus={() => setActive(index)} onClick={() => setActive(index)}
                  onKeyDown={(event) => {
                    const moves: Record<string, number> = { ArrowRight: Math.min(23, h + 1) + d * 24, ArrowLeft: Math.max(0, h - 1) + d * 24, ArrowDown: Math.min(6, d + 1) * 24 + h, ArrowUp: Math.max(0, d - 1) * 24 + h, Home: d * 24, End: d * 24 + 23 };
                    if (moves[event.key] === undefined) return;
                    event.preventDefault();
                    grid.current?.querySelector<HTMLElement>(`[data-cell="${moves[event.key]}"]`)?.focus();
                  }} />;
              })}
            </div>
          ))}
          <div className="flex gap-[2px] text-sm text-muted" aria-hidden><span className="w-10 shrink-0" />{HOURS.map((h) => <span key={h} className="min-w-0 flex-1 overflow-visible whitespace-nowrap">{h % 6 === 0 ? hourLabel(h) : ""}</span>)}</div>
        </div>
      </div>
      <p className="mt-3 min-h-6" aria-live="polite">
        {active !== null ? <><strong className="font-semibold">{num(cells.get(active) ?? 0)}</strong> on {DAYS[Math.floor(active / 24)]}s, {range(active % 24)}</>
          : total >= 20 ? <>The heaviest three hours are <strong className="font-semibold">{DAYS[peak.d]}, {hourLabel(peak.h)} to {hourLabel(peak.h + 3)}</strong>, with {num(peak.n)}.</>
            : <span className="text-muted">Too few to show a pattern.</span>}
      </p>
      {total >= 20 && <p className="mt-1 text-muted">School arrival and dismissal hours (weekdays, 7 to 9 am and 2 to 4 pm) are 12% of the week and had {percent(school, total)} of these.</p>}
    </Section>
  );
}
