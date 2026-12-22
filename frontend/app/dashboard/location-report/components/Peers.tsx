"use client";
import { useEffect, useMemo, useState } from "react";
import { fetchPlaceComparison, type PlaceTotals } from "@/lib/api";
import { ordinal, rankOf } from "@/lib/compare";
import { num, placeName, placeNoun } from "@/lib/format";
import { spanDays, type Period } from "@/lib/periods";
import { Choice, Section } from "./ui";

const METRICS = [
  { id: "severe", label: "Killed or seriously injured", noun: "people killed or seriously injured", one: "person killed or seriously injured", of: (p: PlaceTotals) => p.killed + p.serious },
  { id: "score", label: "Severity score", noun: "severity points", one: "severity point", of: (p: PlaceTotals) => p.score },
  { id: "crashes", label: "All crashes", noun: "crashes", one: "crash", of: (p: PlaceTotals) => p.crashes },
] as const;
type Metric = (typeof METRICS)[number]["id"];

/** Rank one place against every other place in its layer. */
export function Peers({ type, typeName, count, id, period, onPlace }: { type: string; typeName: string; count: number; id: string; period: Period; onPlace: (id: string) => void }) {
  const [totals, setTotals] = useState<{ key: string; rows: PlaceTotals[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [metric, setMetric] = useState<Metric | null>(null);
  const [per, setPer] = useState<"total" | "mile">("total");
  const [hover, setHover] = useState<string | null>(null);
  const days = spanDays(period.start, period.end);
  const inRange = days !== null && days <= 731;
  const key = `${type}|${period.start}|${period.end}`;

  useEffect(() => {
    if (!inRange) return;
    const controller = new AbortController();
    setFailed(false);
    fetchPlaceComparison(type, period.start, period.end, controller.signal)
      .then((rows) => setTotals({ key: `${type}|${period.start}|${period.end}`, rows }))
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [type, period.start, period.end, inRange]);

  // One or two serious injuries can't rank places, so small counts open on the score.
  const mineTotal = totals?.rows.find((p) => p.id === id);
  const severe = mineTotal ? mineTotal.killed + mineTotal.serious : 0;
  const chosen = METRICS.find((m) => m.id === (metric ?? (severe < 5 ? "score" : "severe")))!;
  const ranked = useMemo(() => {
    // Some layers reach far beyond Chicago; places with no crashes on file are not peers.
    const rows = (totals?.rows ?? []).filter((p) => p.crashes > 0 || p.id === id);
    return rows.map((p) => ({ id: p.id, label: placeName(typeName, p.name ?? p.id), value: chosen.of(p) / (per === "mile" ? p.area_square_miles : 1) })).sort((a, b) => b.value - a.value);
  }, [totals, id, typeName, chosen, per]);

  const noun = placeNoun(typeName);
  if (!inRange || count < 3) return null;
  if (failed) return <Section title={`Compared with other ${noun}`}><p className="text-muted">The comparison could not be loaded. Change the dates or reload to try again.</p></Section>;
  if (!totals) return <Section title={`Compared with other ${noun}`}><p className="text-muted" role="status">Adding up crashes in all {num(count)} {noun}…</p></Section>;
  const mine = ranked.find((p) => p.id === id);
  if (ranked.length < 3 || !mine) return null;

  const { rank, tied } = rankOf(mine.value, ranked.map((p) => p.value));
  const middle = ranked[Math.floor(ranked.length / 2)].value;
  const max = ranked[0].value || 1;
  const show = (value: number) => num(per === "mile" && value < 100 ? Number(value.toFixed(1)) : Math.round(value));
  const shown = ranked.find((p) => p.id === hover) ?? mine;
  const place = rank === 1 ? "the most" : `the ${ordinal(rank)} most`;
  const counted = (value: number) => `${show(value)} ${show(value) === "1" ? chosen.one : chosen.noun}${per === "mile" ? " per square mile" : ""}`;
  const tiny = chosen.id !== "score" && chosen.of(mineTotal!) < 5;

  return (
    <Section title={`Compared with other ${noun}`}
      intro={tiny ? <>{mine.label} had {counted(mine.value)}. The middle of all {num(ranked.length)} {noun} had {show(middle)}. A count this small can&rsquo;t rank places fairly, so try the severity score or a longer period.</>
        : <>{mine.label} {tied ? "tied for" : "had"} <strong className="font-semibold text-ink">{place} {chosen.noun}</strong>{per === "mile" ? " per square mile" : ""} of {num(ranked.length)} {noun}: {show(mine.value)}. The middle of the list had {show(middle)}.</>}
      controls={<div className="no-print flex flex-wrap items-center gap-2">
        <select aria-label="Compare by" className="field" value={chosen.id} onChange={(event) => setMetric(event.target.value as Metric)}>{METRICS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
        <Choice name="peer-basis" label="Basis" value={per} onChange={setPer} options={[{ id: "total", label: "Total" }, { id: "mile", label: "Per square mile" }]} />
      </div>}>
      <div className={totals.key === key ? "" : "opacity-50"}>
        <div className={`flex h-36 items-end border-b border-strong ${ranked.length > 100 ? "" : "gap-px sm:gap-[2px]"}`} onMouseLeave={() => setHover(null)}>
          {ranked.map((p) => (
            <button key={p.id} type="button" aria-label={`${p.label}: ${show(p.value)}. Open report.`} aria-current={p.id === id || undefined}
              className={`relative h-full flex-1 ${p.id === id ? "min-w-1" : "min-w-0"}`} onMouseEnter={() => setHover(p.id)} onFocus={() => setHover(p.id)} onBlur={() => setHover(null)} onClick={() => onPlace(p.id)}>
              <span className={`absolute inset-x-0 bottom-0 mx-auto max-w-6 rounded-t-[3px] ${p.id === id ? "bg-serious" : hover === p.id ? "bg-ink" : "bg-none"}`} style={{ height: `${Math.max(0.6, (100 * p.value) / max)}%` }} />
            </button>
          ))}
        </div>
        <p className="mt-2 text-[15px]"><strong className="font-semibold">{shown.label}</strong>: {counted(shown.value)}. {shown.id !== id && <span className="text-muted">Click the bar to open its report.</span>}</p>
      </div>
    </Section>
  );
}
