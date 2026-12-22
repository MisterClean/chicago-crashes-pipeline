export type PresetId = "7d" | "28d" | "91d" | "1yr" | "ytd" | "all";
export interface Period { preset: PresetId | null; start: string; end: string; }

export const PRESETS: { id: PresetId; label: string }[] = [
  { id: "7d", label: "Week" },
  { id: "28d", label: "4 weeks" },
  { id: "91d", label: "13 weeks" },
  { id: "1yr", label: "12 months" },
  { id: "ytd", label: "This year" },
  { id: "all", label: "All years" },
];

const DAY = 86_400_000;
const toDate = (value: string) => new Date(`${value}T00:00:00Z`);
const iso = (date: Date) => date.toISOString().slice(0, 10);
export const addDays = (value: string, days: number) => iso(new Date(toDate(value).getTime() + days * DAY));

/** Inclusive number of days, or null when either end is open. */
export function spanDays(start: string, end: string): number | null {
  return start && end ? Math.round((toDate(end).getTime() - toDate(start).getTime()) / DAY) + 1 : null;
}

/** Presets end on the last complete day of data, not today. */
export function presetPeriod(preset: PresetId, lastDay: string): Period {
  if (preset === "all") return { preset, start: "", end: "" };
  if (preset === "ytd") return { preset, start: `${lastDay.slice(0, 4)}-01-01`, end: lastDay };
  if (preset === "1yr") {
    const start = toDate(lastDay);
    start.setUTCFullYear(start.getUTCFullYear() - 1);
    // Feb 29 rolls to Mar 1, which is already the first day of the year-long window.
    const rolled = start.getUTCDate() !== toDate(lastDay).getUTCDate();
    return { preset, start: rolled ? iso(start) : addDays(iso(start), 1), end: lastDay };
  }
  return { preset, start: addDays(lastDay, 1 - parseInt(preset, 10)), end: lastDay };
}

/** Move a bounded window back or forward by its own length. */
export function stepPeriod(period: Period, direction: -1 | 1, lastDay: string): Period | null {
  const days = spanDays(period.start, period.end);
  if (!days || days < 1) return null;
  const end = addDays(period.end, direction * days);
  if (direction === 1 && end > lastDay) return null;
  return { preset: null, start: addDays(period.start, direction * days), end };
}

export const isPreset = (value: string | null): value is PresetId => PRESETS.some((p) => p.id === value);
