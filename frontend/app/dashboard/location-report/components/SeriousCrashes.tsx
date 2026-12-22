"use client";
import { useState } from "react";
import type { LocationReportResponse, SeriousCrash } from "@/lib/api";
import { blockName, causeName, crashKind, day, isUndetermined, num, weekdayTime } from "@/lib/format";
import type { Focus } from "./CrashMap";
import { Section } from "./ui";

const FIRST = 8;

function outcome(crash: SeriousCrash): string {
  return [crash.killed && `${num(crash.killed)} killed`, crash.serious && `${num(crash.serious)} seriously injured`].filter(Boolean).join(", ");
}

export function SeriousCrashes({ report, onFocus }: { report: LocationReportResponse; onFocus: (focus: Focus) => void }) {
  const [all, setAll] = useState(false);
  const crashes = report.serious_crashes;
  const total = report.summary.severe_crashes;
  if (!crashes.length) return null;
  const rows = all ? crashes : crashes.slice(0, FIRST);
  return (
    <Section title="Fatal and serious crashes, newest first" intro={total > crashes.length ? `The latest ${num(crashes.length)} of ${num(total)}.` : undefined}>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead><tr>
            <th scope="col" className="th">When</th>
            {["Block", "Outcome", "Who was involved", "What happened"].map((label, i) => <th key={label} scope="col" className={`th !text-left ${i > 1 ? "hidden md:table-cell" : ""}`}>{label}</th>)}
          </tr></thead>
          <tbody>{rows.map((crash) => {
            const place = blockName(crash.street, crash.street_no);
            const who = [crash.walking && "someone walking", crash.biking && "someone biking", crash.child_hurt && "a child hurt"].filter(Boolean).join(", ");
            return (
              <tr key={crash.crash_record_id}>
                <td className="td whitespace-nowrap">{day(crash.crash_date)}<span className="block text-sm text-muted">{weekdayTime(crash.crash_date)}</span></td>
                <td className="td !text-left"><button type="button" className="link text-left" onClick={() => onFocus({ longitude: crash.longitude, latitude: crash.latitude, label: place })}>{place}</button>
                  <span className="mt-0.5 block text-sm text-muted md:hidden">{[who || "people in vehicles", crash.hit_and_run && "hit-and-run"].filter(Boolean).join(", ")}</span></td>
                <td className="td !text-left"><span className="flex items-baseline gap-2"><span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${crash.killed ? "bg-killed" : "bg-serious"}`} /><span className={crash.killed ? "font-semibold" : ""}>{outcome(crash)}</span></span></td>
                <td className="td hidden !text-left md:table-cell">{who ? who[0].toUpperCase() + who.slice(1) : <span className="text-muted">People in vehicles</span>}</td>
                <td className="td hidden !text-left md:table-cell">{crashKind(crash.first_crash_type)}{crash.hit_and_run ? ", hit-and-run" : ""}
                  {crash.cause && !isUndetermined(crash.cause) && <span className="block text-sm text-muted">{causeName(crash.cause)}</span>}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
      {crashes.length > FIRST && <button type="button" className="button no-print mt-4" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${num(crashes.length)}`}</button>}
    </Section>
  );
}
