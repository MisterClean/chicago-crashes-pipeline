"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Map, { Layer, Marker, NavigationControl, Popup, Source, type MapLayerMouseEvent, type MapRef } from "react-map-gl/maplibre";
import { setWorkerUrl, type DataDrivenPropertyValueSpecification, type ExpressionSpecification, type LayerSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { bbox } from "@turf/turf";
import type { CrashFeature, HexCell, LocationReportResponse } from "@/lib/api";
import type { Area, LngLat } from "@/lib/area";
import { classBreaks, rampFor } from "@/lib/compare";
import { crashKind, dateTime, num, placeName, shortStreet, streetName } from "@/lib/format";
import { INITIAL_VIEW, MAX_ZOOM, MIN_ZOOM, basemapStyle } from "@/lib/mapStyles";
import { palette, useDark, type Palette } from "@/lib/palette";
import { Choice } from "./ui";

setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).toString());

export interface Focus { longitude: number; latitude: number; label: string; }
type Metric = "score" | "severe" | "walk_bike" | "crashes";
type Mode = "areas" | "crashes";

const METRICS: { id: Metric; label: string; legend: string }[] = [
  { id: "score", label: "Severity score", legend: "Severity score per hexagon" },
  { id: "severe", label: "Killed or seriously injured", legend: "People killed or seriously injured per hexagon" },
  { id: "walk_bike", label: "Walking and biking", legend: "Crashes involving someone walking or biking per hexagon" },
  { id: "crashes", label: "All crashes", legend: "Crashes per hexagon" },
];
const OUR_SOURCES = new Set(["outside", "places", "hexes", "selection", "crashes", "draft"]);

/** Basemaps mix a few labels in among the roads; draw above every road but below the labels on top. */
function firstTopLabel(layers: LayerSpecification[]): string | undefined {
  const base = layers.filter((layer) => !("source" in layer) || !OUR_SOURCES.has(String(layer.source)));
  return base.slice(base.findLastIndex((layer) => layer.type !== "symbol") + 1)[0]?.id;
}

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const FEW_CELLS = 14;

const metricValue = (cell: HexCell, metric: Metric) => (metric === "severe" ? cell.killed + cell.serious : cell[metric]);

function circle([lng, lat]: LngLat, feet: number): GeoJSON.Polygon {
  const meters = feet * 0.3048;
  const ring = Array.from({ length: 65 }, (_, i) => {
    const angle = (2 * Math.PI * (i % 64)) / 64;
    return [lng + (meters / (111_320 * Math.cos((lat * Math.PI) / 180))) * Math.cos(angle), lat + (meters / 111_082) * Math.sin(angle)];
  });
  return { type: "Polygon", coordinates: [ring] };
}

/** Everything outside the area, so the eye stays on the report. */
function outside(area: GeoJSON.Geometry | null): GeoJSON.FeatureCollection {
  const rings = area?.type === "Polygon" ? [area.coordinates[0]] : area?.type === "MultiPolygon" ? area.coordinates.map((p) => p[0]) : [];
  if (!rings.length) return EMPTY;
  const world = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]];
  return { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [world, ...rings] } }] };
}

interface Props {
  area: Area;
  geometry: GeoJSON.Geometry | null;
  outlines: GeoJSON.FeatureCollection | null;
  placeType: string;
  report: LocationReportResponse | null;
  stale: boolean;
  focus: Focus | null;
  onPlace: (id: string) => void;
  onCenter: (center: LngLat) => void;
  onRing: (ring: LngLat[]) => void;
}

export function CrashMap({ area, geometry, outlines, placeType, report, stale, focus, onPlace, onCenter, onRing }: Props) {
  const map = useRef<MapRef>(null);
  const dark = useDark();
  const colors = palette(dark);
  const [ready, setReady] = useState(false);
  const [labelLayer, setLabelLayer] = useState<string>();
  const [metric, setMetric] = useState<Metric>("score");
  const [chosenMode, setMode] = useState<Mode | null>(null);
  const [zoom, setZoom] = useState(INITIAL_VIEW.zoom);
  const [hover, setHover] = useState<Hovered | null>(null);
  const [pinned, setPinned] = useState<Hovered | null>(null);
  const [draft, setDraft] = useState<LngLat[]>([]);

  const cells = useMemo(() => report?.hex_grid.cells ?? [], [report]);
  // A few hexagons over one corner say less than the crashes themselves.
  const mode = chosenMode ?? (cells.length > FEW_CELLS ? "areas" : "crashes");
  const drawing = area.kind === "polygon" && !area.ring;
  const placing = area.kind === "radius" && !area.center;
  const shape = useMemo<GeoJSON.Geometry | null>(() => (
    area.kind === "radius" ? (area.center ? circle(area.center, area.feet) : null)
      : area.kind === "polygon" ? (area.ring ? { type: "Polygon", coordinates: [[...area.ring, area.ring[0]]] } : null)
        : geometry
  ), [area, geometry]);

  useEffect(() => {
    if (!ready || !shape) return;
    const [west, south, east, north] = bbox(shape);
    if ([west, south, east, north].every(Number.isFinite)) {
      // On a phone the legend spans the map, so keep the area above it.
      const narrow = (map.current?.getContainer().clientWidth ?? 0) < 500;
      map.current?.fitBounds([[west, south], [east, north]], { padding: { top: 36, left: 36, right: 36, bottom: narrow ? 160 : 36 }, duration: 700, maxZoom: 17 });
    }
  }, [shape, ready]);

  useEffect(() => { setHover(null); setPinned(null); }, [report, mode, metric]);
  useEffect(() => { if (!drawing) setDraft([]); }, [drawing]);
  useEffect(() => {
    if (focus) map.current?.flyTo({ center: [focus.longitude, focus.latitude], zoom: Math.max(map.current.getZoom(), 16), duration: 700 });
  }, [focus]);

  const breaks = useMemo(() => classBreaks(cells.map((cell) => metricValue(cell, metric))), [cells, metric]);
  const ramp = useMemo(() => rampFor(breaks, colors.ramp), [breaks, colors]);
  const hexes = useMemo<GeoJSON.FeatureCollection>(() => {
    if (!report) return EMPTY;
    const { edge_longitude: dx, edge_latitude: dy } = report.hex_grid;
    return {
      type: "FeatureCollection",
      features: cells.flatMap((cell, index) => {
        const value = metricValue(cell, metric);
        if (!value) return [];
        const ring = Array.from({ length: 7 }, (_, i) => {
          const angle = (Math.PI / 180) * (60 * (i % 6) - 30);
          return [cell.longitude + 0.96 * dx * Math.cos(angle), cell.latitude + 0.96 * dy * Math.sin(angle)];
        });
        return [{ type: "Feature" as const, id: index, properties: { index, value }, geometry: { type: "Polygon" as const, coordinates: [ring] } }];
      }),
    };
  }, [cells, metric, report]);

  const fill = useMemo<DataDrivenPropertyValueSpecification<string>>(() => (
    breaks.length < 2 ? ramp[0] ?? colors.none
      : ["step", ["get", "value"], ramp[0], ...breaks.slice(1).flatMap((b, i) => [b, ramp[i + 1]])] as unknown as ExpressionSpecification
  ), [breaks, ramp, colors]);

  const finish = useCallback((ring: LngLat[]) => {
    if (ring.length >= 3) onRing(ring);
  }, [onRing]);

  const onClick = (event: MapLayerMouseEvent) => {
    const point: LngLat = [event.lngLat.lng, event.lngLat.lat];
    if (drawing) {
      // A double-click arrives as two clicks; keep only the first.
      if (event.originalEvent.detail > 1) return;
      setDraft((ring) => [...ring, point]);
      return;
    }
    if (placing) return onCenter(point);
    const found = read(event, cells);
    if (found?.kind === "place") return onPlace(found.id);
    if (found) return setPinned(found);
    setPinned(null);
    if (area.kind === "radius") onCenter(point);
  };

  const shownHover = pinned ?? hover;
  const showHexes = mode === "areas" && !!report;
  const showPoints = !!report && (mode === "crashes" || zoom >= 15.5);

  return (
    <div className="flex h-full min-w-0 flex-col">
      {report && !drawing && !placing && <div className="no-print mb-3 flex flex-wrap items-center justify-between gap-3">
        <Choice name="map-mode" label="Show on map" value={mode} onChange={setMode}
          options={[{ id: "areas", label: "Hot spots" }, { id: "crashes", label: "Each crash" }]} />
        {mode === "areas" && (
          <label className="flex items-center gap-2 text-[15px]">Color by
            <select className="field" value={metric} onChange={(event) => setMetric(event.target.value as Metric)}>
              {METRICS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </label>
        )}
      </div>}
      <div className="relative h-[68vh] max-h-[680px] min-h-[420px] overflow-hidden lg:h-auto lg:max-h-none lg:min-h-[600px] lg:flex-1 rounded border border-rule bg-panel">
        <Map
          ref={map} initialViewState={INITIAL_VIEW} minZoom={MIN_ZOOM} maxZoom={MAX_ZOOM} mapStyle={basemapStyle(dark)}
          style={{ width: "100%", height: "100%" }} cooperativeGestures dragRotate={false} pitchWithRotate={false}
          doubleClickZoom={!drawing} canvasContextAttributes={{ preserveDrawingBuffer: true }}
          cursor={drawing || placing ? "crosshair" : hover ? "pointer" : "grab"}
          interactiveLayerIds={drawing || placing ? [] : ["crash-points", "hexes", "places-hit"]}
          onLoad={() => setReady(true)}
          onStyleData={(event) => setLabelLayer(firstTopLabel(event.target.getStyle()?.layers ?? []))}
          onZoom={(event) => setZoom(event.viewState.zoom)}
          onMouseMove={(event) => { if (!drawing && !placing) setHover(read(event, cells)); }}
          onMouseLeave={() => setHover(null)}
          onClick={onClick}
          onDblClick={(event) => { if (drawing) { event.preventDefault(); finish(draft); } }}
        >
          <NavigationControl position="top-right" showCompass={false} />
          <Source id="outside" type="geojson" data={outside(shape)}>
            <Layer id="outside" type="fill" beforeId={labelLayer} paint={{ "fill-color": colors.mask, "fill-opacity": 0.62 }} />
          </Source>
          <Source id="places" type="geojson" data={area.kind === "place" && outlines ? outlines : EMPTY}>
            <Layer id="places-hit" type="fill" beforeId={labelLayer} paint={{ "fill-color": colors.ink, "fill-opacity": ["case", ["==", ["get", "id"], hover?.kind === "place" ? hover.id : ""], 0.08, 0] }}
              filter={["!=", ["get", "id"], area.kind === "place" ? area.id ?? "" : ""]} />
            <Layer id="places-line" type="line" beforeId={labelLayer} paint={{ "line-color": colors.outline, "line-width": 0.8, "line-opacity": 0.7 }} />
          </Source>
          <Source id="hexes" type="geojson" data={showHexes ? hexes : EMPTY}>
            <Layer id="hexes" type="fill" beforeId={labelLayer} paint={{ "fill-color": fill, "fill-opacity": stale ? 0.3 : ["interpolate", ["linear"], ["zoom"], 14.5, faded(breaks, 0.86), 16.5, faded(breaks, 0.4)] }} />
            <Layer id="hex-focus" type="line" beforeId={labelLayer} filter={["==", ["get", "index"], shownHover?.kind === "hex" ? shownHover.index : -1]} paint={{ "line-color": colors.ink, "line-width": 2 }} />
          </Source>
          <Source id="selection" type="geojson" data={shape ? { type: "Feature", properties: {}, geometry: shape } : EMPTY}>
            <Layer id="selection-line" type="line" beforeId={labelLayer} paint={{ "line-color": colors.ink, "line-width": 2 }} />
          </Source>
          <Source id="crashes" type="geojson" data={showPoints ? report.crashes_geojson : EMPTY}>
            <Layer id="crash-points" type="circle" layout={{ "circle-sort-key": bySeverity(3, 2, 1, 0) }}
              paint={{
                "circle-color": bySeverity(colors.killed, colors.serious, colors.injured, colors.none) as ExpressionSpecification,
                "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, bySeverity(4, 3.5, 2, 1.5), 15, bySeverity(8, 7, 5, 4), 18, bySeverity(12, 11, 9, 8)],
                "circle-stroke-color": colors.surface, "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 12, 0.3, 15, 1.2],
                "circle-opacity": stale ? 0.3 : 0.95,
              }} />
          </Source>
          {drawing && draft.length > 1 && (
            <Source id="draft" type="geojson" data={{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: draft.length > 2 ? [...draft, draft[0]] : draft } }}>
              <Layer id="draft" type="line" paint={{ "line-color": colors.ink, "line-width": 2 }} />
            </Source>
          )}
          {drawing && draft.map(([lng, lat], i) => (
            <Marker key={i} longitude={lng} latitude={lat}><span className="block h-3 w-3 rounded-full border-2 border-page bg-ink" /></Marker>
          ))}
          {area.kind === "radius" && area.center && <Marker longitude={area.center[0]} latitude={area.center[1]}><span className="block h-2.5 w-2.5 rounded-full border-2 border-page bg-ink" /></Marker>}
          {focus && <Marker longitude={focus.longitude} latitude={focus.latitude}><span className="pointer-events-none block h-12 w-12 rounded-full border-[3px] border-ink" /></Marker>}
          {shownHover && !drawing && (
            <Popup longitude={shownHover.at[0]} latitude={shownHover.at[1]} closeButton={false} closeOnClick={false} offset={10} maxWidth="280px" className={pinned ? "" : "pointer-events-none"}>
              <Detail item={shownHover} placeType={placeType} />
            </Popup>
          )}
        </Map>
        {drawing || placing ? (
          <div className="absolute left-3 top-3 flex max-w-[75%] items-center gap-3 rounded bg-ink px-3 py-2 text-[15px] text-page">
            {placing ? "Click the map to place the center of your circle."
              : draft.length < 3 ? "Click the map to add corners. You need at least three." : <>
                <button type="button" className="underline underline-offset-2" onClick={() => finish(draft)}>Finish shape</button>
                <button type="button" className="underline underline-offset-2" onClick={() => setDraft((ring) => ring.slice(0, -1))}>Undo corner</button>
              </>}
          </div>
        ) : report && report.summary.crashes > 0 && (
          <Legend colors={colors} mode={mode} metric={metric} breaks={breaks} ramp={ramp} edge={report.hex_grid.edge_feet} />
        )}
      </div>
      {showPoints && report.map_truncated && (
        <p className="mt-2 text-sm text-muted">Single crashes on the map stop at the latest {num(report.crashes_geojson.features.length)}. Hexagons and every number on this page use all {num(report.summary.crashes)}.</p>
      )}
    </div>
  );
}

type Hovered =
  | { kind: "hex"; index: number; at: LngLat; cell: HexCell }
  | { kind: "crash"; at: LngLat; crash: CrashFeature["properties"] }
  | { kind: "place"; at: LngLat; id: string; name: string };

function read(event: MapLayerMouseEvent, cells: HexCell[]): Hovered | null {
  const feature = event.features?.[0];
  if (!feature) return null;
  const at: LngLat = [event.lngLat.lng, event.lngLat.lat];
  if (feature.layer.id === "hexes") {
    const index = Number(feature.properties.index);
    return cells[index] ? { kind: "hex", index, at: [cells[index].longitude, cells[index].latitude], cell: cells[index] } : null;
  }
  if (feature.layer.id === "crash-points") return { kind: "crash", at, crash: feature.properties as CrashFeature["properties"] };
  return { kind: "place", at, id: String(feature.properties.id), name: String(feature.properties.name ?? "") };
}

/** Low classes sit back, so the eye lands on the worst places first. */
function faded(breaks: number[], full: number): number | ExpressionSpecification {
  return breaks.length < 4 ? full : ["step", ["get", "value"], full * 0.55, breaks[1], full * 0.8, breaks[2], full];
}

function bySeverity<T extends string | number>(killed: T, serious: T, injured: T, none: T): ExpressionSpecification {
  return ["case", [">", ["get", "injuries_fatal"], 0], killed, [">", ["get", "injuries_incapacitating"], 0], serious, [">", ["get", "injuries_total"], 0], injured, none];
}

function Detail({ item, placeType }: { item: Hovered; placeType: string }) {
  if (item.kind === "place") return <p className="text-[15px]"><strong>{placeName(placeType, item.name)}</strong><br /><span className="text-muted">Click to open its report</span></p>;
  if (item.kind === "crash") {
    const { crash } = item;
    const others = crash.injuries_total - crash.injuries_fatal - crash.injuries_incapacitating;
    const harm = [
      crash.injuries_fatal > 0 && `${num(crash.injuries_fatal)} killed`,
      crash.injuries_incapacitating > 0 && `${num(crash.injuries_incapacitating)} seriously injured`,
      others > 0 && `${num(others)} with other injuries`,
    ].filter(Boolean).join(", ");
    return (
      <div className="text-[15px] leading-snug">
        <p className="font-semibold">{harm || "No injury reported"}</p>
        <p>{crashKind(crash.first_crash_type)}{crash.hit_and_run_i ? ", hit-and-run" : ""}</p>
        <p className="text-muted">{crash.street_name ? streetName(crash.street_name) : "Street not recorded"}, {dateTime(crash.crash_date)}</p>
      </div>
    );
  }
  const { cell } = item;
  const names = [...new Set((cell.streets ?? []).map(shortStreet))];
  return (
    <div className="min-w-44 text-[15px]">
      <p className="mb-1 font-semibold">{names.length ? `Around ${names.join(" & ")}` : "Unnamed location"}</p>
      <table className="w-full tabular-nums"><tbody>
        {([["Severity score", cell.score], ["Crashes", cell.crashes], ["Killed", cell.killed], ["Seriously injured", cell.serious], ["Other injuries", cell.other_injured], ["Walking or biking", cell.walk_bike]] as const).map(([label, value]) => (
          <tr key={label}><th scope="row" className="pr-4 text-left font-normal text-muted">{label}</th><td className="text-right font-medium">{num(value)}</td></tr>
        ))}
      </tbody></table>
    </div>
  );
}

function Legend({ colors, mode, metric, breaks, ramp, edge }: { colors: Palette; mode: Mode; metric: Metric; breaks: number[]; ramp: string[]; edge: number }) {
  return (
    <div className="pointer-events-none absolute bottom-11 left-3 max-w-[calc(100%-1.5rem)] rounded bg-page sm:bottom-3 px-3 py-2 text-sm">
      {mode === "areas" ? (breaks.length ? <>
        <p className="mb-1.5 font-medium">{METRICS.find((m) => m.id === metric)?.legend}</p>
        <div className="flex">
          {breaks.map((from, i) => {
            const to = breaks[i + 1] === undefined ? null : breaks[i + 1] - 1;
            return (
              <div key={from} className="min-w-10 pr-[2px] text-center">
                <span className="block h-3" style={{ background: ramp[i] }} />
                <span className="px-0.5 tabular-nums text-muted">{to === null ? (breaks.length > 1 || from > 1 ? `${num(from)}+` : num(from)) : to > from ? `${num(from)}–${num(to)}` : num(from)}</span>
              </div>
            );
          })}
        </div>
        <p className="mt-0.5 text-muted">Each hexagon is about {num(Math.round((edge * Math.sqrt(3)) / 10) * 10)} feet across.</p>
      </> : <p>Nothing to show for this measure.</p>) : (
        <ul className="space-y-0.5">
          {([["Someone killed", colors.killed], ["Someone seriously injured", colors.serious], ["Other injury", colors.injured], ["No injury reported", colors.none]] as const).map(([label, color]) => (
            <li key={label} className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />{label}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
