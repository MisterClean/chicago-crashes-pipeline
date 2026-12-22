"use client";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import {
  fetchCoverage, fetchLocationReport, fetchPlaceGeometry, fetchPlaceItems, fetchPlaceOutlines, fetchPlaceTypes,
  type LocationReportRequest, type LocationReportResponse, type PlaceItem, type PlaceType,
} from "@/lib/api";
import { areaFromParams, areaParams, areaRequest, type Area, type LngLat } from "@/lib/area";
import { usableBaseline } from "@/lib/compare";
import { centerName, num, placeName } from "@/lib/format";
import { isPreset, presetPeriod, type Period } from "@/lib/periods";
import { initialReportDates } from "@/lib/reportDates";
import { Actions } from "./components/Actions";
import { Controls } from "./components/Controls";
import { Costs } from "./components/Costs";
import type { Focus } from "./components/CrashMap";
import { Headline } from "./components/Headline";
import { HotSpots } from "./components/HotSpots";
import { How } from "./components/How";
import { Method } from "./components/Method";
import { Peers } from "./components/Peers";
import { SeriousCrashes } from "./components/SeriousCrashes";
import { Trend } from "./components/Trend";
import { Section } from "./components/ui";
import { When } from "./components/When";
import { Who } from "./components/Who";

const CrashMap = dynamic(() => import("./components/CrashMap").then((m) => m.CrashMap), {
  ssr: false, loading: () => <div className="h-[68vh] max-h-[680px] min-h-[420px] rounded border border-rule bg-panel" />,
});

// The Loop community area on the original installation.
const DEFAULT_AREA: Extract<Area, { kind: "place" }> = { kind: "place", type: "layer:4", id: "259" };

interface Shown { report: LocationReportResponse; request: LocationReportRequest; area: Area; period: Period; }

export default function LocationReportPage() {
  return (
    <Suspense fallback={<p className="mx-auto max-w-[1320px] px-4 py-10 text-muted sm:px-6" role="status">Loading the crash report…</p>}>
      <LocationReport />
    </Suspense>
  );
}

function yesterday(): string {
  const chicago = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date(Date.now() - 86_400_000));
  return chicago.slice(0, 10);
}

/** Links may carry a rolling period, exact dates, or nothing. */
function initialPeriod(params: URLSearchParams, lastDay: string): Period {
  const preset = params.get("range");
  if (isPreset(preset)) return presetPeriod(preset, lastDay);
  const year = presetPeriod("1yr", lastDay);
  if (!params.has("start_date") && !params.has("end_date")) return year;
  const { startDate, endDate } = initialReportDates(params, { startDate: year.start, endDate: year.end });
  return { preset: null, start: startDate, end: endDate };
}

function LocationReport() {
  const searchParams = useSearchParams();
  const params = useRef(new URLSearchParams(searchParams.toString())).current;
  const [lastDay, setLastDay] = useState<string | null>(null);
  const [firstDay, setFirstDay] = useState<string | null>(null);
  const [area, setArea] = useState<Area>(() => areaFromParams(params) ?? DEFAULT_AREA);
  const [period, setPeriod] = useState<Period | null>(null);
  const [types, setTypes] = useState<PlaceType[]>([]);
  const [places, setPlaces] = useState<{ type: string; items: PlaceItem[] } | null>(null);
  const [outlines, setOutlines] = useState<{ type: string; data: GeoJSON.FeatureCollection } | null>(null);
  const [geometry, setGeometry] = useState<GeoJSON.Geometry | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [focus, setFocus] = useState<Focus | null>(null);
  const mapSection = useRef<HTMLDivElement>(null);
  const placeType = area.kind === "place" ? area.type : null;
  const placeId = area.kind === "place" ? area.id : null;

  // Presets are anchored to the data, so wait for its last full day.
  useEffect(() => {
    const controller = new AbortController();
    const begin = (last: string) => {
      if (controller.signal.aborted) return;
      setLastDay(last);
      setPeriod(initialPeriod(params, last));
    };
    fetchCoverage(controller.signal).then((coverage) => { setFirstDay(coverage.first_date); begin(coverage.last_full_date ?? yesterday()); }, () => begin(yesterday()));
    fetchPlaceTypes(controller.signal).then((found) => {
      setTypes(found);
      // An installation without the default layer opens on its first one.
      setArea((current) => (current === DEFAULT_AREA && found.length && !found.some((t) => t.id === DEFAULT_AREA.type) ? { kind: "place", type: found[0].id, id: null } : current));
    }).catch((err) => { if (!controller.signal.aborted) console.error("Place types failed to load", err); });
    return () => controller.abort();
  }, [params]);

  useEffect(() => {
    if (!placeType) return;
    const controller = new AbortController();
    fetchPlaceItems(placeType, controller.signal).then((items) => {
      setPlaces({ type: placeType, items });
      // A layer holding a single place, such as the whole city, needs no second choice.
      if (items.length === 1) setArea((current) => (current.kind === "place" && current.type === placeType && !current.id ? { ...current, id: items[0].id } : current));
    }).catch((err) => { if (!controller.signal.aborted) console.error("Places failed to load", err); });
    fetchPlaceOutlines(placeType, controller.signal).then((data) => setOutlines({ type: placeType, data }))
      .catch((err) => { if (!controller.signal.aborted) console.error("Outlines failed to load", err); });
    return () => controller.abort();
  }, [placeType]);

  useEffect(() => {
    setGeometry(null);
    if (!placeType || !placeId) return;
    const controller = new AbortController();
    fetchPlaceGeometry(placeType, placeId, controller.signal).then((place) => setGeometry(place.geometry))
      .catch((err) => { if (!controller.signal.aborted) console.error("Boundary failed to load", err); });
    return () => controller.abort();
  }, [placeType, placeId]);

  // Any change to the area or dates reloads the report. The old one stays,
  // dimmed, until the new one arrives.
  useEffect(() => {
    if (!period) return;
    const selection = areaRequest(area);
    const query = new URLSearchParams({ ...areaParams(area), ...(period.preset ? { range: period.preset } : { start_date: period.start, end_date: period.end }) });
    window.history.replaceState(null, "", `?${query}${window.location.hash}`);
    setFocus(null);
    setError(null);
    if (!selection) {
      setShown(null);
      setLoading(false);
      return;
    }
    if (period.start && period.end && period.start > period.end) {
      setError("The start date is after the end date.");
      setLoading(false);
      return;
    }
    const request: LocationReportRequest = { ...selection, ...(period.start && { start_date: period.start }), ...(period.end && { end_date: period.end }) };
    const controller = new AbortController();
    setLoading(true);
    const timer = setTimeout(() => {
      fetchLocationReport(request, controller.signal)
        .then((report) => { setShown({ report, request, area, period }); setLoading(false); })
        .catch((err) => {
          if (controller.signal.aborted) return;
          setError(err instanceof Error ? err.message : "The report could not be loaded.");
          setLoading(false);
        });
    }, area.kind === "radius" ? 300 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [area, period, attempt]);

  const typeName = types.find((type) => type.id === placeType)?.name ?? "";
  const options = useMemo(() => (places && places.type === placeType ? places.items.map((item) => ({ id: item.id, label: placeName(typeName, item.name) })) : []), [places, placeType, typeName]);
  const nameOf = (of: Area, report?: LocationReportResponse): string => {
    if (of.kind === "radius") {
      const near = of.center && report ? centerName(report.hex_grid, of.center) : null;
      return `Within ${num(of.feet)} feet${near ? ` of ${near}` : ""}`;
    }
    if (of.kind === "polygon") return "Your drawn area";
    return options.find((option) => option.id === of.id)?.label ?? "Crash report";
  };
  const name = shown ? nameOf(shown.area, shown.report) : "";
  useEffect(() => { document.title = name ? `${name} | Chicago Crash Report` : "Chicago Crash Report"; }, [name]);

  const openPlace = useCallback((id: string) => {
    setArea((current) => (current.kind === "place" ? { ...current, id } : current));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);
  const focusOnMap = useCallback((next: Focus | null) => {
    setFocus(next);
    if (next) mapSection.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, []);
  const setCenter = useCallback((center: LngLat) => setArea((current) => (current.kind === "radius" ? { ...current, center } : current)), []);
  const setRing = useCallback((ring: LngLat[]) => setArea({ kind: "polygon", ring }), []);

  const report = shown?.report ?? null;
  const baseline = report ? usableBaseline(report.baseline) : null;
  const prompt = area.kind === "place" ? "Choose a place above, or click one on the map." : area.kind === "radius" ? "Click the map to place your circle." : "Click around the area you want on the map.";

  return (
    <>
      {period && lastDay && (
        <Controls area={area} period={period} lastDay={lastDay} placeTypes={types} places={options}
          loadingPlaces={!!placeType && places?.type !== placeType} onArea={setArea} onPeriod={setPeriod} />
      )}
      <div className="mx-auto max-w-[1320px] px-4 sm:px-6">
        {error && (
          <div role="alert" className="mt-6 flex flex-wrap items-center gap-4 rounded border border-worse px-4 py-3">
            <p>{error}</p><button type="button" className="button" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
          </div>
        )}
        <p role="status" className={loading ? "pt-3 text-[15px] text-muted" : "sr-only"}>{loading ? "Updating the report…" : shown ? `Report ready for ${name}` : prompt}</p>
        <div className={`transition-opacity ${loading && shown ? "opacity-50" : ""}`} aria-busy={loading}>
          {shown && report && lastDay ? (
            <div className="relative">
              <Headline name={name} report={report} period={shown.period} baseline={baseline} firstDay={firstDay} lastDay={lastDay} />
              <div className="mt-6 lg:absolute lg:right-0 lg:top-9 lg:mt-0"><Actions request={shown.request} /></div>
            </div>
          ) : !loading && !error && <h1 className="pt-8 text-3xl font-bold">{prompt}</h1>}
        </div>
        <div ref={mapSection} className="scroll-mt-20">
          <Section title={report || loading ? "Where the harm is" : "Choose an area"} intro={report ? <>The stronger the color, the worse the crashes. <a className="link" href="#method">How the severity score works</a>.</> : undefined}>
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
              <CrashMap area={area} geometry={geometry} outlines={outlines && outlines.type === placeType ? outlines.data : null} placeType={typeName}
                report={report} stale={loading} focus={focus} onPlace={openPlace} onCenter={setCenter} onRing={setRing} />
              {report && <HotSpots report={report} focus={focus} onFocus={setFocus} />}
            </div>
          </Section>
        </div>
        {shown && report && (
          <div className={`transition-opacity ${loading ? "opacity-50" : ""}`}>
            <Trend report={report} period={shown.period} />
            {shown.area.kind === "place" && shown.area.type && shown.area.id && (
              <Peers type={shown.area.type} typeName={typeName} count={options.length} id={shown.area.id} period={shown.period} onPlace={openPlace} />
            )}
            <SeriousCrashes key={shown.request.place_id ?? "area"} report={report} onFocus={focusOnMap} />
            <div className="grid grid-cols-1 gap-x-12 lg:grid-cols-2">
              <Who report={report} />
              <When data={report.hour_day_counts} />
            </div>
            <How report={report} />
            <Costs report={report} period={shown.period} baseline={baseline} />
            <Method weights={report.severity_weights} />
          </div>
        )}
      </div>
    </>
  );
}
