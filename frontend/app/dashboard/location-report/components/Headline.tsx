"use client";
import type { Baseline, LocationReportResponse, PeriodSummary } from "@/lib/api";
import { CITYWIDE_REPORTING, compareCounts } from "@/lib/compare";
import { dayRange, num, plural, shortMoney } from "@/lib/format";
import { addDays, spanDays, type Period } from "@/lib/periods";

export const baselineLabel = (baseline: Baseline) =>
  baseline.kind === "same_weeks_last_year" ? "the same days a year earlier"
    : baseline.kind === "same_dates_last_year" ? "the year before" : "the period before";

function rate(count: number, days: number): string | null {
  if (count < 2 || days < 14) return null;
  const every = days / count;
  if (every >= 1.5) return `one person every ${every < 10 ? Number(every.toFixed(1)) : Math.round(every)} days`;
  return every >= 0.75 ? "about one person a day" : `about ${num(Math.round(count / days))} people a day`;
}

export function Headline({ name, report, period, baseline, firstDay, lastDay }: {
  name: string; report: LocationReportResponse; period: Period; baseline: Baseline | null; firstDay: string | null; lastDay: string;
}) {
  const now = report.summary;
  const severe = now.killed + now.serious;
  const days = spanDays(period.start, period.end);
  const pace = days ? rate(severe, days) : null;
  const fresh = !period.end || period.end > addDays(lastDay, -7);

  return (
    <div className="pt-8">
      <h1 className="text-4xl font-bold leading-tight sm:text-5xl lg:pr-[21rem]">{name}</h1>
      <p className="mt-1 text-lg text-muted">{dayRange(period.start || firstDay || "", period.end || lastDay)}</p>
      <p className="mt-6 max-w-[56ch] text-xl leading-snug sm:text-[26px] sm:leading-snug">
        <Lead now={now} />
        {pace && <> That is {pace}.</>}
      </p>
      <Figures now={now} baseline={baseline} />
      <div className="mt-4 max-w-[85ch] space-y-1 text-[15px] text-muted">
        {baseline ? (
          <p>Compared with {baselineLabel(baseline)}, {dayRange(baseline.start_date, baseline.end_date)}. Changes in gray are small enough to be chance. A bold, colored change is bigger than the random swing you would expect.</p>
        ) : (period.start || firstDay || "") < CITYWIDE_REPORTING ? (
          <p>Counts before September 2017 are incomplete, because police districts were still moving to electronic crash reports. Don&rsquo;t read the early years as safer.</p>
        ) : report.baseline ? (
          <p>No earlier period is shown for comparison, because crash records before September 2017 are incomplete.</p>
        ) : null}
        {fresh && <p>The newest days are still filling in. Lately about 85% of crash reports have been posted within two days and 98% within a week.</p>}
      </div>
    </div>
  );
}

function Lead({ now }: { now: PeriodSummary }) {
  if (!now.crashes) return <>Police recorded no crashes here in this period.</>;
  const crashes = plural(now.crashes, "crash", "crashes");
  if (!now.killed && !now.serious) {
    const hurt = now.minor + now.possible;
    return hurt
      ? <><strong className="font-semibold">{plural(hurt, "person was", "people were")} hurt</strong> in {crashes}. No one was killed or seriously injured.</>
      : <>No one was reported hurt in {crashes}.</>;
  }
  const serious = <strong className="font-semibold">{plural(now.serious, "person was", "people were")} seriously injured</strong>;
  if (!now.killed) return <>{serious} in {crashes}. No one was killed.</>;
  const killed = <strong className="font-semibold">{plural(now.killed, "person was", "people were")} killed</strong>;
  return now.serious ? <>{killed} and {serious} in {crashes}.</> : <>{killed} in {crashes}.</>;
}

function Figures({ now, baseline }: { now: PeriodSummary; baseline: Baseline | null }) {
  const hurt = (s: PeriodSummary) => s.killed + s.serious + s.minor + s.possible;
  const figures: { label: string; of: (s: PeriodSummary) => number }[] = [
    { label: "Killed", of: (s) => s.killed },
    { label: "Seriously injured", of: (s) => s.serious },
    { label: "Hurt or killed, any severity", of: hurt },
    { label: "Hurt or killed while walking or biking", of: (s) => s.walking_hurt + s.biking_hurt },
    { label: "Children hurt or killed", of: (s) => s.children_hurt },
    { label: "Hit-and-run crashes", of: (s) => s.hit_and_run },
    { label: "All crashes", of: (s) => s.crashes },
  ];
  return (
    <dl className="mt-8 grid grid-cols-2 gap-x-6 gap-y-6 border-t-2 border-ink pt-4 sm:grid-cols-4 xl:grid-cols-8">
      {figures.map(({ label, of }) => (
        <div key={label} className="flex flex-col">
          <dt className="min-h-[2.6em] text-[15px] leading-tight text-muted">{label}</dt>
          <dd className="mt-1 text-3xl font-bold">{num(of(now))}</dd>
          {baseline && <ChangeNote current={of(now)} previous={of(baseline.summary)} />}
        </div>
      ))}
      <div className="flex flex-col">
        <dt className="min-h-[2.6em] text-[15px] leading-tight text-muted">Estimated cost to society</dt>
        <dd className="mt-1 text-3xl font-bold">{shortMoney(now.societal_cost)}</dd>
        <dd className="mt-1 text-sm leading-snug"><a href="#cost" className="link">How this adds up</a></dd>
      </div>
    </dl>
  );
}

export function ChangeNote({ current, previous }: { current: number; previous: number }) {
  const change = compareCounts(current, previous);
  if (change.direction === "same") return <dd className="mt-1 text-sm leading-snug text-muted">No change</dd>;
  const word = change.direction === "up" ? "Up" : "Down";
  if (!change.clear) return <dd className="mt-1 text-sm leading-snug text-muted">{word} from {num(previous)}</dd>;
  return (
    <dd className={`mt-1 text-sm font-semibold leading-snug ${change.direction === "up" ? "text-worse" : "text-better"}`}>
      {change.direction === "up" ? "▲" : "▼"} {word}{change.percent !== null ? ` ${Math.abs(change.percent)}%` : ""} from {num(previous)}
    </dd>
  );
}
