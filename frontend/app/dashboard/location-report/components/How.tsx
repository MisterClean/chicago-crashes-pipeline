"use client";
import type { LocationReportResponse } from "@/lib/api";
import { causeName, crashKind, isUndetermined, num, percent } from "@/lib/format";
import { Section } from "./ui";

interface Row { name: string; score: number; crashes: number; severe: number; }

function Ranked({ caption, rows, total }: { caption: string; rows: Row[]; total: number }) {
  const max = Math.max(1, ...rows.map((row) => row.score));
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead><tr>
          <th scope="col" className="th">{caption}</th><th scope="col" className="th">Share of severity score</th><th scope="col" className="th">Crashes</th><th scope="col" className="th">Killed or seriously injured</th>
        </tr></thead>
        <tbody>{rows.map((row) => (
          <tr key={row.name}>
            <th scope="row" className="td w-1/2 font-normal">{row.name}
              <span aria-hidden className="mt-1.5 block h-2 rounded-r bg-bar" style={{ width: `${(100 * row.score) / max}%` }} /></th>
            <td className="td">{percent(row.score, total)}</td><td className="td">{num(row.crashes)}</td><td className="td font-semibold">{num(row.severe)}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

export function How({ report }: { report: LocationReportResponse }) {
  const { summary } = report;
  const kinds = report.crash_kinds.slice(0, 8).map((k) => ({ name: crashKind(k.kind), score: k.score, crashes: k.crashes, severe: k.killed + k.serious }));
  const known = report.causes.filter((c) => !isUndetermined(c.cause));
  const unknown = report.causes.filter((c) => isUndetermined(c.cause)).reduce((sum, c) => sum + c.crashes, 0);
  const knownScore = known.reduce((sum, c) => sum + c.score, 0);
  const causes = [...known].sort((a, b) => b.score - a.score).slice(0, 8).map((c) => ({ name: causeName(c.cause), score: c.score, crashes: c.crashes, severe: c.severe }));
  if (!summary.crashes) return null;
  return (
    <div className="grid grid-cols-1 gap-x-12 lg:grid-cols-2">
      <Section title="What kind of crash" intro="Ranked by harm, not by how often they happen.">
        <Ranked caption="Type of crash" rows={kinds} total={summary.score} />
      </Section>
      <Section title="What police say caused it" intro={unknown > 0 ? <>Police recorded no cause for <strong className="font-semibold text-ink">{percent(unknown, summary.crashes)}</strong> of crashes. This ranks the rest.</> : undefined}>
        {causes.length ? <Ranked caption="Main cause" rows={causes} total={knownScore} /> : <p className="text-muted">No causes were recorded.</p>}
      </Section>
    </div>
  );
}
