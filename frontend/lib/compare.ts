import type { Baseline } from "./api";

export type Direction = "up" | "down" | "same";
export interface Change { direction: Direction; clear: boolean; percent: number | null; }

/**
 * Compare two counts from equal-length windows.
 *
 * Crash counts swing at random. Given the combined total, an unchanged street
 * would split it about evenly, so a change is "clear" only when the difference
 * exceeds 1.96 standard errors (with a continuity correction). Counts below ten
 * combined are never called clear.
 */
export function compareCounts(current: number, previous: number): Change {
  const total = current + previous;
  const gap = Math.abs(current - previous);
  return {
    direction: current === previous ? "same" : current > previous ? "up" : "down",
    clear: total >= 10 && (gap - 1) / Math.sqrt(total) >= 1.96,
    percent: previous > 0 ? Math.round((100 * (current - previous)) / previous) : null,
  };
}

/** Every police district files electronically from this date; earlier counts are incomplete. */
export const CITYWIDE_REPORTING = "2017-09-01";
export const usableBaseline = (baseline: Baseline | null) =>
  baseline && baseline.start_date >= CITYWIDE_REPORTING ? baseline : null;

/** Rank 1 is the highest value. Ties share a rank. */
export function rankOf(value: number, all: number[]): { rank: number; tied: boolean } {
  return { rank: 1 + all.filter((v) => v > value).length, tied: all.filter((v) => v === value).length > 1 };
}

export function ordinal(n: number): string {
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th";
  return `${n}${suffix}`;
}

/**
 * Class breaks for a skewed count. Returns the lowest value of each class.
 * Small ranges get one class per value; otherwise classes hold fewer places as
 * the count climbs, so the darkest color stays rare.
 */
export function classBreaks(values: number[], classes = 6): number[] {
  const sorted = values.filter((v) => v > 0).sort((a, b) => a - b);
  if (!sorted.length) return [];
  const unique = [...new Set(sorted)];
  if (unique.length <= classes) return unique;
  const cuts = [0, 0.4, 0.65, 0.82, 0.93, 0.98].slice(0, classes);
  return [...new Set(cuts.map((q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]))];
}

/** Spread fewer classes across the whole ramp so the top class is always darkest. */
export function rampFor(breaks: number[], ramp: readonly string[]): string[] {
  if (breaks.length === 1) return [ramp[Math.floor(ramp.length / 2)]];
  return breaks.map((_, i) => ramp[Math.round((i * (ramp.length - 1)) / (breaks.length - 1))]);
}
