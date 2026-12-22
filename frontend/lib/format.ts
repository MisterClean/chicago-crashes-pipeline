const count = new Intl.NumberFormat("en-US");
const fullMoney = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

export const num = (value: number) => count.format(value);
export const money = (value: number) => fullMoney.format(value);

/** $11.3M, $846K, $950 */
export function shortMoney(value: number): string {
  for (const [size, suffix] of [[1e9, "B"], [1e6, "M"], [1e3, "K"]] as const) {
    if (value >= size) {
      const scaled = value / size;
      return `$${scaled.toFixed(scaled >= 100 || suffix === "K" ? 0 : 1)}${suffix}`;
    }
  }
  return money(value);
}

export function percent(part: number, whole: number, digits = 0): string {
  if (!whole) return "0%";
  const value = (100 * part) / whole;
  if (value > 0 && value < 1 && digits === 0) return "<1%";
  return `${value.toFixed(digits)}%`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

/** Dates are calendar days, so format them in UTC and never shift them. */
export function day(value: string, year = true): string {
  return new Date(`${value.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC",
  });
}

export function dayRange(start: string, end: string): string {
  if (!start && !end) return "All records";
  if (!start) return `Through ${day(end)}`;
  if (!end) return `Since ${day(start)}`;
  if (start === end) return day(start);
  return `${day(start, start.slice(0, 4) !== end.slice(0, 4))} – ${day(end)}`;
}

/** Crash timestamps are Chicago wall time without an offset. */
export function dateTime(value: string): string {
  return new Date(`${value.slice(0, 19)}Z`).toLocaleString("en-US", {
    weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC",
  });
}

export const weekdayTime = (value: string) => new Date(`${value.slice(0, 19)}Z`).toLocaleString("en-US", {
  weekday: "short", hour: "numeric", minute: "2-digit", timeZone: "UTC",
});

export function hourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  return `${h % 12 || 12} ${h < 12 ? "am" : "pm"}`;
}

const DIRECTIONS = new Set(["N", "S", "E", "W", "NB", "SB", "EB", "WB", "NE", "NW", "SE", "SW", "IL", "US"]);

export function titleCase(value: string): string {
  return value.toLowerCase().replace(/[\p{L}\d][\p{L}\d'’]*/gu, (word) => {
    const upper = word.toUpperCase();
    if (DIRECTIONS.has(upper)) return upper;
    const name = word[0].toUpperCase() + word.slice(1);
    return name.replace(/^(Mc|O['’])(\p{Ll})/u, (_, prefix, letter) => prefix + letter.toUpperCase());
  });
}

/** "N MILWAUKEE AVE" → "Milwaukee Ave" */
export function streetName(street: string, direction = false): string {
  return titleCase(direction ? street : street.replace(/^[NSEW] /, ""));
}

export function blockName(street: string | null, number: string | number | null): string {
  if (!street) return "Location not named";
  // Police file every crash on the airport's terminal roads under one made-up address.
  if (/^(?:[NSEW] )?OHARE ST$/.test(street)) return "O’Hare Airport";
  const block = number === null || number === "" ? NaN : Math.floor(Number(number) / 100) * 100;
  if (!Number.isFinite(block) || block < 0) return streetName(street, true);
  if (block === 0) return `1–99 ${streetName(street, true)}`;
  const [, direction = "", rest] = /^(?:([NSEW]) )?(.*)$/.exec(street) ?? [];
  return `${block}${direction ? ` ${direction}` : ""} ${titleCase(rest)}`;
}

/** Name a spot by its two main streets, or by block when one street dominates. */
export function spotName(streets: { street: string; crashes: number; block: number | null }[] | null): string {
  if (!streets?.length) return "Location not named";
  const first = streets[0];
  const total = streets.reduce((sum, s) => sum + s.crashes, 0);
  const cross = streets.find((s) => shortStreet(s.street) !== shortStreet(first.street) && s.crashes / total >= 0.15);
  if (cross) return `${shortStreet(first.street)} & ${shortStreet(cross.street)}`;
  const block = blockName(first.street, first.block);
  return /^\d/.test(block) ? `${block} block` : block;
}

/** Two spots can share a long block, so say which end each one is on. */
export function spotNames(spots: { streets: Parameters<typeof spotName>[0]; longitude: number; latitude: number }[]): string[] {
  const names = spots.map((spot) => spotName(spot.streets));
  return names.map((name, i) => {
    const same = spots.filter((_, j) => names[j] === name);
    if (same.length < 2) return name;
    const spread = (key: "longitude" | "latitude") => Math.max(...same.map((s) => s[key])) - Math.min(...same.map((s) => s[key]));
    const key = spread("latitude") > spread("longitude") * 0.75 ? "latitude" : "longitude";
    const order = [...same].sort((a, b) => b[key] - a[key]).indexOf(spots[i]);
    if (order > 0 && order < same.length - 1) return `${name}, middle`;
    return `${name}, ${key === "latitude" ? (order ? "south" : "north") : order ? "west" : "east"} end`;
  });
}

/** "S LAKE SHORE DR SB" → "Lake Shore Dr"; other streets lose their suffix too. */
export const shortStreet = (street: string) => {
  const name = streetName(street).replace(/ (NB|SB|EB|WB)$/, "");
  return /Lake Shore/.test(name) ? "Lake Shore Dr" : name.replace(/ (Ave|St|Rd|Blvd|Dr|Pkwy|Pl|Ct|Ter|Ln|Sq|Hwy)$/, "");
};

/** Name a point by the two busiest crash streets in its hexagon; one street alone is too vague. */
export function centerName(grid: { edge_longitude: number; edge_latitude: number; cells: { longitude: number; latitude: number; streets: string[] | null }[] }, [lng, lat]: [number, number]): string | null {
  const cell = grid.cells.find((c) => Math.hypot((c.longitude - lng) / grid.edge_longitude, (c.latitude - lat) / grid.edge_latitude) <= 1);
  const names = [...new Set((cell?.streets ?? []).map(shortStreet))];
  return names.length > 1 ? names.join(" & ") : null;
}

const PLACE_NOUNS: Record<string, [string, string]> = {
  "Wards": ["Ward", "wards"],
  "House Districts": ["House District", "House districts"],
  "Senate Districts": ["Senate District", "Senate districts"],
  "IL House Districts": ["House District", "House districts"],
  "IL Senate Districts": ["Senate District", "Senate districts"],
  "Police Beats": ["Police Beat", "police beats"],
  "Community Areas": ["", "community areas"],
  "Elementary School Attendance Boundaries": ["", "elementary school areas"],
};

export const placeNoun = (typeName: string) => PLACE_NOUNS[typeName]?.[1] ?? typeName.toLowerCase();

/** Uploaded labels can be bare numbers ("27") or shouted ("LOOP"). */
export function placeName(typeName: string, name: string): string {
  const prefix = PLACE_NOUNS[typeName]?.[0] ?? "";
  const number = /^(?:District |Ward |Beat )?(\d+)$/.exec(name)?.[1];
  if (number) return `${prefix || typeName.replace(/s$/, "")} ${number}`;
  return name === name.toUpperCase() ? titleCase(name) : name;
}

const CRASH_KINDS: Record<string, string> = {
  "PARKED MOTOR VEHICLE": "Hit a parked vehicle",
  "REAR END": "Rear-end",
  "SIDESWIPE SAME DIRECTION": "Sideswipe, same direction",
  "SIDESWIPE OPPOSITE DIRECTION": "Sideswipe, opposite direction",
  "TURNING": "Turning vehicle",
  "ANGLE": "Angle (T-bone)",
  "FIXED OBJECT": "Hit a fixed object",
  "OTHER OBJECT": "Hit another object",
  "PEDESTRIAN": "Hit someone walking",
  "PEDALCYCLIST": "Hit someone biking",
  "HEAD ON": "Head-on",
  "REAR TO FRONT": "Backing, rear to front",
  "REAR TO SIDE": "Backing, rear to side",
  "REAR TO REAR": "Backing, rear to rear",
  "OTHER NONCOLLISION": "Other, no collision",
  "OVERTURNED": "Overturned vehicle",
  "UNKNOWN": "Not recorded",
};
const CAUSES: Record<string, string> = {
  "FAILING TO YIELD RIGHT-OF-WAY": "Failing to yield",
  "FAILING TO REDUCE SPEED TO AVOID CRASH": "Failing to slow down",
  "IMPROPER OVERTAKING/PASSING": "Improper passing",
  "IMPROPER TURNING/NO SIGNAL": "Improper turn or no signal",
  "DISREGARDING TRAFFIC SIGNALS": "Running a red light",
  "DISREGARDING STOP SIGN": "Running a stop sign",
  "DRIVING SKILLS/KNOWLEDGE/EXPERIENCE": "Driver skill or inexperience",
  "OPERATING VEHICLE IN ERRATIC, RECKLESS, CARELESS, NEGLIGENT OR AGGRESSIVE MANNER": "Reckless or aggressive driving",
  "UNDER THE INFLUENCE OF ALCOHOL/DRUGS (USE WHEN ARREST IS EFFECTED)": "Drunk or drugged driving (arrest)",
  "HAD BEEN DRINKING (USE WHEN ARREST IS NOT MADE)": "Had been drinking (no arrest)",
  "DRIVING ON WRONG SIDE/WRONG WAY": "Wrong side or wrong way",
  "VISION OBSCURED (SIGNS, TREE LIMBS, BUILDINGS, ETC.)": "Blocked view",
  "PHYSICAL CONDITION OF DRIVER": "Driver's physical condition",
  "EQUIPMENT - VEHICLE CONDITION": "Vehicle condition",
  "DISTRACTION - FROM INSIDE VEHICLE": "Distraction inside the vehicle",
  "DISTRACTION - FROM OUTSIDE VEHICLE": "Distraction outside the vehicle",
  "EXCEEDING AUTHORIZED SPEED LIMIT": "Speeding",
  "EXCEEDING SAFE SPEED FOR CONDITIONS": "Too fast for conditions",
};
const sentence = (value: string) => value[0].toUpperCase() + value.slice(1).toLowerCase();
export const crashKind = (value: string | null | undefined) => value ? CRASH_KINDS[value] ?? sentence(value) : "Not recorded";
export const causeName = (value: string | null | undefined) => value ? CAUSES[value] ?? sentence(value) : "Not recorded";
/** Codes that say a cause was not established. */
export const isUndetermined = (cause: string) => ["UNABLE TO DETERMINE", "NOT APPLICABLE", "UNKNOWN"].includes(cause);
