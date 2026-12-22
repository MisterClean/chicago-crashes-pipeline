"use client";
import { useState } from "react";
import type { LocationReportResponse } from "@/lib/api";
import { num, percent, plural, spotNames, streetName } from "@/lib/format";
import type { Focus } from "./CrashMap";
import { Choice, Key, StackBar } from "./ui";

interface Counts { crashes: number; killed: number; serious: number; other_injured: number; score: number; walk_bike: number; }

function harm({ killed, serious, other_injured }: Counts): string {
  const parts = [killed && `${num(killed)} killed`, serious && `${num(serious)} seriously injured`, other_injured && `${num(other_injured)} other ${other_injured === 1 ? "injury" : "injuries"}`].filter(Boolean);
  return parts.length ? parts.join(", ") : "no injuries reported";
}

/** Points by outcome; the bar lengths add up to the severity score. */
const parts = (row: Counts, w: LocationReportResponse["severity_weights"]) => {
  const killed = row.killed * w.fatal;
  const serious = row.serious * w.serious;
  return [{ tone: "killed" as const, value: killed }, { tone: "serious" as const, value: serious }, { tone: "injured" as const, value: Math.max(0, row.score - killed - serious) }];
};

export function HotSpots({ report, focus, onFocus }: { report: LocationReportResponse; focus: Focus | null; onFocus: (focus: Focus | null) => void }) {
  const [view, setView] = useState<"spots" | "streets">("spots");
  // Two scrapes on one corner in a week are not a pattern worth ranking.
  const spots = report.hot_spots.filter((spot) => spot.score > 2).slice(0, 8);
  const streets = report.corridors.filter((street) => street.score > 2).slice(0, 8);
  const names = spotNames(spots);
  const rows = view === "spots" ? spots : streets;
  const max = Math.max(1, ...rows.map((row) => row.score));
  const share = spots.reduce((sum, spot) => sum + spot.score, 0);

  return (
    <div>
      <Choice name="hot-spots" label="Rank" value={view} onChange={setView} options={[{ id: "spots", label: "Worst spots" }, { id: "streets", label: "Worst streets" }]} />
      <ol className="mt-3">
        {rows.map((row, i) => {
          const spot = view === "spots" ? spots[i] : null;
          const name = spot ? names[i] : streetName(streets[i].street, true);
          const active = !!spot && focus?.longitude === spot.longitude && focus.latitude === spot.latitude;
          const body = (
            <>
              <span className="flex items-baseline justify-between gap-3">
                <span className="font-semibold">{i + 1}. {name}</span>
                <span className="tabular-nums">{num(row.score)}</span>
              </span>
              <span className="mt-1 block"><StackBar parts={parts(row, report.severity_weights)} max={max} height="h-2" /></span>
              <span className="mt-1 block text-sm leading-snug text-muted">{plural(row.crashes, "crash", "crashes")}: {harm(row)}</span>
            </>
          );
          return (
            <li key={`${view}-${i}`} className="border-b border-rule">
              {spot ? (
                <button type="button" aria-pressed={active} className={`w-full px-2 py-2 text-left ${active ? "bg-panel" : "hover:bg-panel"}`}
                  onClick={() => onFocus(active ? null : { longitude: spot.longitude, latitude: spot.latitude, label: name })}>{body}</button>
              ) : <div className="px-2 py-2">{body}</div>}
            </li>
          );
        })}
        {!rows.length && <li className="py-6 text-muted">{view === "spots" ? "No spot stands out. Crashes here were spread out or minor." : "No street stands out."}</li>}
      </ol>
      <div className="mt-3 space-y-2">
        {rows.length > 0 && <Key items={[{ tone: "killed", label: "Killed" }, { tone: "serious", label: "Seriously injured" }, { tone: "injured", label: "Other" }]} />}
        {view === "spots" && spots.length >= 5 && share >= 0.05 * report.summary.score && (
          <p className="text-sm text-muted">Each spot is about 300 by 300 feet. Together these {spots.length} hold {percent(share, report.summary.score)} of the area&rsquo;s severity score.</p>
        )}
      </div>
    </div>
  );
}
