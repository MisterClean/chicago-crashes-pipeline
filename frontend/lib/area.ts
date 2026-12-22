export type LngLat = [number, number];
export type Area =
  | { kind: "place"; type: string | null; id: string | null }
  | { kind: "radius"; center: LngLat | null; feet: number }
  | { kind: "polygon"; ring: LngLat[] | null };

export const MIN_RADIUS = 25;
export const MAX_RADIUS = 26_400;
export const DEFAULT_RADIUS = 1_000;

/** Values the report API needs for this area, or null until one is chosen. */
export function areaRequest(area: Area) {
  if (area.kind === "place") return area.type && area.id ? { place_type: area.type, place_id: area.id } : null;
  if (area.kind === "radius") {
    return area.center ? { longitude: area.center[0], latitude: area.center[1], radius_feet: area.feet } : null;
  }
  return area.ring ? { polygon: area.ring } : null;
}

const finite = (value: string | null) => (value !== null && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null);
const onEarth = ([lng, lat]: LngLat) => Math.abs(lng) <= 180 && Math.abs(lat) <= 90;

/** Read an area from a shared link; anything malformed is ignored. */
export function areaFromParams(params: Pick<URLSearchParams, "get">): Area | null {
  const type = params.get("place_type");
  const id = params.get("place_id");
  if (type && id) return { kind: "place", type, id };
  const lng = finite(params.get("lng"));
  const lat = finite(params.get("lat"));
  if (lng !== null && lat !== null && onEarth([lng, lat])) {
    const feet = finite(params.get("radius")) ?? DEFAULT_RADIUS;
    return { kind: "radius", center: [lng, lat], feet: Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, Math.round(feet))) };
  }
  const ring = params.get("polygon")?.split(";").map((pair) => pair.split(",").map(Number) as LngLat);
  if (ring && ring.length >= 3 && ring.length <= 200 && ring.every((p) => p.length === 2 && p.every(Number.isFinite) && onEarth(p))) {
    return { kind: "polygon", ring };
  }
  return null;
}

export function areaParams(area: Area): Record<string, string> {
  if (area.kind === "place" && area.type && area.id) return { place_type: area.type, place_id: area.id };
  if (area.kind === "radius" && area.center) {
    return { lng: area.center[0].toFixed(5), lat: area.center[1].toFixed(5), radius: String(area.feet) };
  }
  if (area.kind === "polygon" && area.ring && area.ring.length <= 200) {
    return { polygon: area.ring.map((p) => p.map((v) => v.toFixed(5)).join(",")).join(";") };
  }
  return {};
}
