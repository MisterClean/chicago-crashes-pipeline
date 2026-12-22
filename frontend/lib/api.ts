// Use absolute URL for server-side rendering, relative for client-side
const API_BASE =
  typeof window === "undefined"
    ? process.env.BACKEND_URL || "http://127.0.0.1:8003"
    : process.env.NEXT_PUBLIC_API_URL || "/api";

// API Key for server-side requests (set in Railway environment)
const API_KEY = process.env.API_KEY || "";

// Header name for API key authentication
const API_KEY_HEADER = "X-API-Key";

// Helper to get auth headers for server-side requests
function getAuthHeaders(): HeadersInit {
  // Only include API key on server-side where it's available from env
  if (typeof window === "undefined" && API_KEY) {
    return { [API_KEY_HEADER]: API_KEY };
  }
  return {};
}

export interface CrashFeature {
  type: "Feature";
  geometry: {
    type: "Point";
    coordinates: [number, number];
  };
  properties: {
    crash_record_id: string;
    crash_date: string;
    injuries_total: number;
    injuries_fatal: number;
    injuries_incapacitating: number;
    hit_and_run_i: boolean;
    crash_type: string;
    street_name?: string | null;
    primary_contributory_cause?: string | null;
    first_crash_type?: string | null;
    walking?: boolean;
    biking?: boolean;
  };
}

export interface CrashGeoJSON {
  type: "FeatureCollection";
  features: CrashFeature[];
}

export interface SyncStatus {
  last_sync: string | null;
  is_syncing: boolean;
  crashes_count: number;
  people_count: number;
  vehicles_count: number;
}

export async function fetchSyncStatus(): Promise<SyncStatus> {
  const res = await fetch(`${API_BASE}/sync/status`, {
    headers: getAuthHeaders(),
    cache: "no-store", // Always fresh
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch sync status: ${res.statusText}`);
  }

  return res.json();
}

// Location Report Types
// Cost Breakdown Types
export interface InjuryClassificationCost {
  classification: string;
  classification_label: string;
  count: number;
  unit_economic_cost: number;
  unit_qaly_cost: number;
  subtotal_economic: number;
  subtotal_societal: number;
}

export interface VehicleCostBreakdown {
  count: number;
  unit_economic_cost: number;
  unit_qaly_cost: number;
  subtotal_economic: number;
  subtotal_societal: number;
}

export interface CostBreakdown {
  injury_costs: InjuryClassificationCost[];
  vehicle_costs: VehicleCostBreakdown;
  total_economic: number;
  total_societal: number;
}

export interface LocationReportStats {
  total_crashes: number;
  total_injuries: number;
  total_fatalities: number;
  pedestrians_involved: number;
  cyclists_involved: number;
  hit_and_run_count: number;
  incapacitating_injuries: number;
  children_injured: number;
  crashes_with_injuries: number;
  crashes_with_fatalities: number;
  // Cost estimates (2024$) - FHWA methodology
  estimated_economic_damages: number;
  estimated_societal_costs: number;
  total_vehicles: number;
  unknown_injury_count: number;
  // Detailed cost breakdown
  cost_breakdown?: CostBreakdown;
}

export interface CrashCauseSummary {
  cause: string;
  crashes: number;
  injuries: number;
  fatalities: number;
  percentage: number;
  severe: number;
  score: number;
}

export interface MonthlyTrendPoint {
  month: string;
  partial: boolean;
  crashes: number;
  injuries: number;
  fatalities: number;
  serious?: number;
  walk_bike_hurt?: number;
  score?: number;
}

/** One seven-day block, counted back from the report's last day. */
export interface WeeklyTrendPoint {
  start_date: string;
  end_date: string;
  crashes: number;
  injuries: number;
  fatalities: number;
  serious: number;
  walk_bike_hurt: number;
  score: number;
}

/** Totals for one time window. People counts are people, not crashes. */
export interface PeriodSummary {
  crashes: number;
  killed: number;
  serious: number;
  minor: number;
  possible: number;
  severe_crashes: number;
  injury_crashes: number;
  hit_and_run: number;
  hit_and_run_injury: number;
  walk_bike_crashes: number;
  score: number;
  walking_hurt: number;
  walking_severe: number;
  biking_hurt: number;
  biking_severe: number;
  children_hurt: number;
  children_severe: number;
  seniors_hurt: number;
  seniors_severe: number;
  economic_cost: number;
  societal_cost: number;
}

export interface Baseline {
  kind: "same_weeks_last_year" | "same_dates_last_year" | "preceding_period";
  start_date: string;
  end_date: string;
  summary: PeriodSummary;
}

interface HarmCounts {
  crashes: number;
  killed: number;
  serious: number;
  other_injured: number;
  score: number;
}

export interface HexCell extends HarmCounts {
  longitude: number;
  latitude: number;
  walk_bike: number;
  streets: string[] | null;
}

export interface HexGrid {
  edge_feet: number;
  edge_longitude: number;
  edge_latitude: number;
  cells: HexCell[];
}

export interface HotSpot extends HarmCounts {
  longitude: number;
  latitude: number;
  walk_bike: number;
  streets: { street: string; crashes: number; block: number | null }[] | null;
}

export interface Corridor extends HarmCounts { street: string; walk_bike: number; }
export interface CrashKind extends HarmCounts { kind: string; }

export interface SeriousCrash {
  crash_record_id: string;
  crash_date: string;
  killed: number;
  serious: number;
  other_injured: number;
  walking: boolean;
  biking: boolean;
  child_hurt: boolean;
  hit_and_run: boolean | null;
  first_crash_type: string | null;
  cause: string | null;
  street_no: string | null;
  street: string | null;
  longitude: number;
  latitude: number;
}

export interface PlaceTotals extends HarmCounts {
  id: string;
  name: string | null;
  area_square_miles: number;
}

export interface Coverage { first_date: string; last_date: string; last_full_date: string; }

export interface HourDayCount { day: number; hour: number; crashes: number; injury_crashes: number; severe_crashes: number; walk_bike_crashes: number; }
export interface RoadUserSeverity { road_user: string; people: number; fatal: number; incapacitating: number; other_injury: number; no_injury: number; unknown: number; }

export interface LocationReportResponse {
  hour_day_counts: HourDayCount[];
  road_user_severity: RoadUserSeverity[];
  map_limit: number;
  map_truncated: boolean;
  stats: LocationReportStats;
  summary: PeriodSummary;
  baseline: Baseline | null;
  weekly_trends: WeeklyTrendPoint[];
  hex_grid: HexGrid;
  hot_spots: HotSpot[];
  corridors: Corridor[];
  crash_kinds: CrashKind[];
  serious_crashes: SeriousCrash[];
  area_square_miles: number;
  severity_weights: { fatal: number; serious: number; minor: number; possible: number };
  causes: CrashCauseSummary[];
  monthly_trends: MonthlyTrendPoint[];
  crashes_geojson: CrashGeoJSON;
  query_area_geojson: {
    type: "Feature";
    geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon;
    properties: Record<string, unknown>;
  };
}

export interface LocationReportRequest {
  latitude?: number;
  longitude?: number;
  radius_feet?: number;
  polygon?: [number, number][];
  place_type?: string;
  place_id?: string;
  start_date?: string;
  end_date?: string;
}

export type LocationReportDataset =
  | "crashes"
  | "people"
  | "vehicles"
  | "vision_zero";

export interface LocationReportExportRequest extends LocationReportRequest {
  datasets: LocationReportDataset[];
}

export async function exportLocationReport(
  request: LocationReportExportRequest,
  apiKey = ""
): Promise<string> {
  const headers: HeadersInit = apiKey ? { [API_KEY_HEADER]: apiKey } : getAuthHeaders();
  const create = await fetch(`${API_BASE}/exports`, {
    method: "POST", headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(request),
  });
  if (create.status === 401 || create.status === 403) throw new Error("This server requires a valid API key for exports.");
  if (!create.ok) throw new Error(`Unable to queue export (${create.status}).`);
  let job = await create.json();
  const deadline = Date.now() + 30 * 60 * 1000;
  while (job.status === "queued" || job.status === "running") {
    if (Date.now() > deadline) throw new Error(`Export ${job.id} is still processing. Please check again later.`);
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const status = await fetch(`${API_BASE}/exports/${job.id}`, { headers, cache: "no-store" });
    if (!status.ok) throw new Error(`Unable to check export ${job.id}.`);
    job = await status.json();
  }
  if (job.status !== "completed") throw new Error(job.error || `Export ${job.status}. Please try again.`);
  const download = await fetch(`${API_BASE}/exports/${job.id}/download`, { headers, cache: "no-store" });
  if (!download.ok) throw new Error("Unable to retrieve the export download link.");
  const { url } = await download.json();
  return url;
}

// Places API Types
export interface PlaceType {
  id: string;
  name: string;
  source: "native" | "uploaded";
  feature_count: number;
}

export interface PlaceItem {
  id: string;
  name: string;
  display_name: string;
}

export interface PlaceGeometry {
  place_type: string;
  place_id: string;
  name: string;
  geometry: GeoJSON.Geometry;
}

export async function fetchLocationReport(
  request: LocationReportRequest,
  signal?: AbortSignal
): Promise<LocationReportResponse> {
  const res = await fetch(`${API_BASE}/dashboard/location-report`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...getAuthHeaders(),
    },
    body: JSON.stringify(request),
    cache: "no-store",
    signal,
  });

  if (!res.ok) {
    const detail = await res.json().then((body) => body?.detail, () => null);
    throw new Error(typeof detail === "string" ? detail : `The report could not be loaded (${res.status}).`);
  }

  return res.json();
}

// Places API Functions
export async function fetchPlaceTypes(signal?: AbortSignal): Promise<PlaceType[]> {
  const res = await fetch(`${API_BASE}/places/types`, {
    headers: getAuthHeaders(),
    cache: "no-store",
    signal,
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch place types: ${res.statusText}`);
  }

  return res.json();
}

export async function fetchPlaceItems(placeType: string, signal?: AbortSignal): Promise<PlaceItem[]> {
  const res = await fetch(`${API_BASE}/places/types/${encodeURIComponent(placeType)}/items`, {
    headers: getAuthHeaders(),
    cache: "no-store",
    signal,
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch place items: ${res.statusText}`);
  }

  return res.json();
}

export async function fetchPlaceGeometry(
  placeType: string,
  placeId: string,
  signal?: AbortSignal
): Promise<PlaceGeometry> {
  const res = await fetch(
    `${API_BASE}/places/types/${encodeURIComponent(placeType)}/items/${encodeURIComponent(placeId)}/geometry`,
    {
      headers: getAuthHeaders(),
      cache: "no-store",
      signal,
    }
  );

  if (!res.ok) {
    throw new Error(`Failed to fetch place geometry: ${res.statusText}`);
  }

  return res.json();
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, { headers: getAuthHeaders(), cache: "no-store", signal });
  if (!res.ok) throw new Error(`Request failed (${res.status}).`);
  return res.json();
}

/** First and last crash dates held by the server. */
export function fetchCoverage(signal?: AbortSignal): Promise<Coverage> {
  return getJson("/dashboard/coverage", signal);
}

/** Simplified boundaries of every place in a layer, for choosing one on the map. */
export function fetchPlaceOutlines(placeType: string, signal?: AbortSignal): Promise<GeoJSON.FeatureCollection> {
  return getJson(`/places/types/${encodeURIComponent(placeType)}/outlines`, signal);
}

/** Totals for every place in a layer over the same dates. */
export function fetchPlaceComparison(
  placeType: string, start: string, end: string, signal?: AbortSignal,
): Promise<PlaceTotals[]> {
  const dates = new URLSearchParams({ start_date: start, end_date: end });
  return getJson(`/places/types/${encodeURIComponent(placeType)}/comparison?${dates}`, signal);
}
