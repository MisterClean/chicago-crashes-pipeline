"use client";
import type { Baseline, LocationReportResponse } from "@/lib/api";
import { money, num, percent, plural, shortMoney } from "@/lib/format";
import { spanDays, type Period } from "@/lib/periods";
import { baselineLabel } from "./Headline";
import { Section, StackBar, type Severity } from "./ui";

const ROWS: Record<string, { label: string; code: string; tone: Severity }> = {
  "FATAL": { label: "Killed", code: "K", tone: "killed" },
  "INCAPACITATING INJURY": { label: "Seriously injured", code: "A", tone: "serious" },
  "NONINCAPACITATING INJURY": { label: "Visible, less serious injury", code: "B", tone: "injured" },
  "REPORTED, NOT EVIDENT": { label: "Possible injury", code: "C", tone: "injured" },
};

export function Costs({ report, period, baseline }: { report: LocationReportResponse; period: Period; baseline: Baseline | null }) {
  const breakdown = report.stats.cost_breakdown;
  if (!breakdown || !report.summary.crashes) return null;
  const { total_economic: economic, total_societal: society, vehicle_costs: vehicles } = breakdown;
  const quality = society - economic;
  const rows = [
    ...breakdown.injury_costs.filter((row) => ROWS[row.classification]).map((row) => ({ ...ROWS[row.classification], ...row })),
    { label: "Vehicles in crashes where no one was hurt", code: "O", tone: "none" as const, ...vehicles },
  ];
  const max = Math.max(1, ...rows.map((row) => row.subtotal_societal));
  const severe = rows.filter((row) => row.code === "K" || row.code === "A").reduce((sum, row) => sum + row.subtotal_societal, 0);
  const severePeople = rows.filter((row) => row.code === "K" || row.code === "A").reduce((sum, row) => sum + row.count, 0);
  const days = spanDays(period.start, period.end);
  const headcount = report.summary.killed + report.summary.serious;
  const fatal = rows.find((row) => row.code === "K");
  const facts = [
    days && days > 1 ? { value: shortMoney(society / days), label: "a day" } : null,
    { value: shortMoney(society / report.summary.crashes), label: "for the average crash" },
    { value: shortMoney(society / report.area_square_miles), label: "per square mile" },
    severePeople ? { value: percent(severe, society), label: "from people killed or seriously injured" } : null,
    baseline ? { value: shortMoney(baseline.summary.societal_cost), label: baselineLabel(baseline) } : null,
  ].filter((fact) => fact !== null);

  return (
    <Section id="cost" title="What it costs">
      <div className="grid grid-cols-1 gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div>
          <p className="text-5xl font-bold">{shortMoney(society)}</p>
          <p className="mt-1 text-lg">estimated cost to society, in 2024 dollars</p>
          <dl className="mt-6 space-y-4">
            <div>
              <dt className="flex justify-between gap-4"><span>Direct costs</span><strong className="font-semibold">{shortMoney(economic)}</strong></dt>
              <dd aria-hidden className="mt-1 h-2.5 rounded-r bg-bar" style={{ width: percent(economic, society, 2) }} />
              <dd className="mt-1 text-[15px] text-muted">Medical care, emergency response, lost work, legal and insurance costs, property damage.</dd>
            </div>
            <div>
              <dt className="flex justify-between gap-4"><span>Lost life and health</span><strong className="font-semibold">{shortMoney(quality)}</strong></dt>
              <dd aria-hidden className="mt-1 h-2.5 rounded-r bg-strong" style={{ width: percent(quality, society, 2) }} />
              <dd className="mt-1 text-[15px] text-muted">The value of years of life lost and years lived with pain or disability.</dd>
            </div>
          </dl>
        </div>
        <dl className="grid content-start gap-x-8 sm:grid-cols-2">
          {facts.map((fact) => (
            <div key={fact.label} className="border-t border-rule py-3">
              <dd className="text-2xl font-bold">{fact.value}</dd><dt className="text-muted">{fact.label}</dt>
            </div>
          ))}
        </dl>
      </div>
      <div className="mt-10 overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">Estimated crash costs by outcome</caption>
          <thead>
            <tr>
              <th scope="col" className="th">Outcome</th><th scope="col" className="th">Count</th><th scope="col" className="th">Cost of each</th>
              <th scope="col" className="th hidden md:table-cell">Direct costs</th><th scope="col" className="th hidden md:table-cell">Lost life and health</th><th scope="col" className="th">Total</th><th scope="col" className="th hidden md:table-cell">Share</th>
            </tr>
          </thead>
          <tbody>{rows.map((row) => (
            <tr key={row.code} className={row.count ? "" : "text-muted"}>
              <th scope="row" className="td w-[30%] font-normal">{row.label} <abbr title={`KABCO injury code ${row.code}`} className="text-sm text-muted no-underline">{row.code}</abbr>
                {row.subtotal_societal > 0 && <span className="mt-1.5 block"><StackBar max={max} height="h-2" parts={[{ tone: row.tone, value: row.subtotal_societal }]} /></span>}</th>
              <td className="td">{num(row.count)}</td><td className="td">{money(row.unit_economic_cost + row.unit_qaly_cost)}</td>
              <td className="td hidden md:table-cell">{shortMoney(row.subtotal_economic)}</td><td className="td hidden md:table-cell">{shortMoney(row.subtotal_societal - row.subtotal_economic)}</td>
              <td className="td font-semibold">{shortMoney(row.subtotal_societal)}</td><td className="td hidden md:table-cell">{percent(row.subtotal_societal, society)}</td>
            </tr>
          ))}</tbody>
          <tfoot><tr className="font-bold">
            <th scope="row" className="py-3 text-left">Total</th><td /><td />
            <td className="hidden md:table-cell py-3 pl-3 text-right tabular-nums">{shortMoney(economic)}</td><td className="hidden md:table-cell py-3 pl-3 text-right tabular-nums">{shortMoney(quality)}</td><td className="py-3 pl-3 text-right tabular-nums">{shortMoney(society)}</td><td className="hidden md:table-cell py-3 pl-3 text-right tabular-nums">100%</td>
          </tr></tfoot>
        </table>
      </div>
      <div className="mt-3 max-w-[85ch] space-y-1 text-[15px] text-muted">
        <p>Unit costs are the Federal Highway Administration&rsquo;s, <a className="link" href="https://highways.dot.gov/sites/fhwa.dot.gov/files/2025-10/CrashCostFactSheet_508_OCT2025.pdf" target="_blank" rel="noopener noreferrer">published October 2025</a>. Injuries are counted per person. When no one was hurt, damage is counted per vehicle.</p>
        {fatal && <p>One death adds {shortMoney(fatal.unit_economic_cost + fatal.unit_qaly_cost)}, so totals for a small area or a short period can jump from one report to the next.</p>}
        {severePeople !== headcount && <p>Costs use person records, which show {num(severePeople)} people killed or seriously injured here. The crash records used above show {num(headcount)}.</p>}
        {report.stats.unknown_injury_count > 0 && <p>{plural(report.stats.unknown_injury_count, "person", "people")} with no injury status on file {report.stats.unknown_injury_count === 1 ? "is" : "are"} left out, so this is a slight undercount.</p>}
      </div>
    </Section>
  );
}
