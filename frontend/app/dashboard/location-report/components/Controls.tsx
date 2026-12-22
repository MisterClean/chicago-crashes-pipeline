"use client";
import { useEffect, useState } from "react";
import { DEFAULT_RADIUS, MAX_RADIUS, MIN_RADIUS, type Area } from "@/lib/area";
import { PRESETS, presetPeriod, stepPeriod, type Period, type PresetId } from "@/lib/periods";
import { num, placeNoun } from "@/lib/format";
import type { PlaceType } from "@/lib/api";
import { PlacePicker, type PlaceOption } from "./PlacePicker";

interface Props {
  area: Area;
  period: Period;
  lastDay: string;
  placeTypes: PlaceType[];
  places: PlaceOption[];
  loadingPlaces: boolean;
  onArea: (area: Area) => void;
  onPeriod: (period: Period) => void;
}

const logMin = Math.log(MIN_RADIUS);
const logSpan = Math.log(MAX_RADIUS) - logMin;

export function Controls({ area, period, lastDay, placeTypes, places, loadingPlaces, onArea, onPeriod }: Props) {
  const typeName = area.kind === "place" ? placeTypes.find((type) => type.id === area.type)?.name ?? "" : "";
  // One menu covers every way of choosing an area.
  const menu = area.kind === "place" ? area.type ?? "" : area.kind;
  const changeMenu = (value: string) => {
    if (value === "radius") onArea({ kind: "radius", center: null, feet: DEFAULT_RADIUS });
    else if (value === "polygon") onArea({ kind: "polygon", ring: null });
    else onArea({ kind: "place", type: value, id: null });
  };

  return (
    <div className="no-print z-30 lg:sticky lg:top-0 border-b border-rule bg-page">
      <div className="mx-auto flex max-w-[1320px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <select aria-label="Kind of area" className="field w-full truncate sm:w-56" value={menu} onChange={(event) => changeMenu(event.target.value)}>
            {!placeTypes.length && area.kind === "place" && <option value={menu}>Loading areas…</option>}
            <optgroup label="Places">
              {placeTypes.map((type) => <option key={type.id} value={type.id}>{type.name === "Elementary School Attendance Boundaries" ? "Elementary school areas" : type.name}</option>)}
            </optgroup>
            <optgroup label="Your own area">
              <option value="radius">Circle around a point</option>
              <option value="polygon">Shape drawn on the map</option>
            </optgroup>
          </select>
          {area.kind === "place" && (
            <PlacePicker options={places} value={area.id} loading={loadingPlaces} noun={placeNoun(typeName) || "places"}
              onChange={(id) => onArea({ kind: "place", type: area.type, id })} />
          )}
          {area.kind === "radius" && <Radius feet={area.feet} onChange={(feet) => onArea({ ...area, feet })} />}
          {area.kind === "polygon" && area.ring && (
            <button type="button" className="button" onClick={() => onArea({ kind: "polygon", ring: null })}>Draw a new shape</button>
          )}
        </div>
        <Dates period={period} lastDay={lastDay} onPeriod={onPeriod} />
      </div>
    </div>
  );
}

function Radius({ feet, onChange }: { feet: number; onChange: (feet: number) => void }) {
  const [text, setText] = useState(String(feet));
  useEffect(() => setText(String(feet)), [feet]);
  const commit = () => {
    const value = Math.round(Number(text));
    if (Number.isFinite(value) && value > 0) onChange(Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, value)));
    else setText(String(feet));
  };
  return (
    <div className="flex items-center gap-2 text-[15px]">
      <input type="range" min={0} max={100} step={0.5} aria-label="Radius" aria-valuetext={`${num(feet)} feet`} className="w-32 accent-[var(--ink)]"
        value={(100 * (Math.log(feet) - logMin)) / logSpan}
        onChange={(event) => {
          const raw = Math.exp(logMin + (logSpan * Number(event.target.value)) / 100);
          const step = raw < 200 ? 5 : raw < 2000 ? 50 : 100;
          onChange(Math.max(MIN_RADIUS, Math.round(raw / step) * step));
        }} />
      <input inputMode="numeric" aria-label="Radius in feet" className="field w-20 text-right" value={text}
        onChange={(event) => setText(event.target.value)} onBlur={commit} onKeyDown={(event) => { if (event.key === "Enter") commit(); }} />
      <span>feet</span>
    </div>
  );
}

function Dates({ period, lastDay, onPeriod }: { period: Period; lastDay: string; onPeriod: (period: Period) => void }) {
  const earlier = stepPeriod(period, -1, lastDay);
  const later = stepPeriod(period, 1, lastDay);
  const edit = (change: Partial<Period>) => onPeriod({ ...period, ...change, preset: null });
  const arrow = "button w-9 shrink-0 px-0";
  return (
    <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
      <select aria-label="Time period" className="field w-full sm:w-auto" value={period.preset ?? "custom"}
        onChange={(event) => { if (event.target.value !== "custom") onPeriod(presetPeriod(event.target.value as PresetId, lastDay)); }}>
        {PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{preset.id === "ytd" || preset.id === "all" ? preset.label : `Latest ${preset.label.toLowerCase()}`}</option>)}
        {!period.preset && <option value="custom">Custom dates</option>}
      </select>
      <div className="flex w-full items-center gap-1 sm:w-auto">
        <button type="button" className={arrow} disabled={!earlier} aria-label="Earlier period" title="Earlier period" onClick={() => earlier && onPeriod(earlier)}>‹</button>
        <input type="date" aria-label="From" className="field min-w-0 flex-1 px-1.5 text-sm sm:px-2 sm:text-[15px] sm:w-[8.75rem] sm:flex-none" value={period.start} max={period.end || undefined} onChange={(event) => edit({ start: event.target.value })} />
        <span className="text-muted">to</span>
        <input type="date" aria-label="To" className="field min-w-0 flex-1 px-1.5 text-sm sm:px-2 sm:text-[15px] sm:w-[8.75rem] sm:flex-none" value={period.end} min={period.start || undefined} onChange={(event) => edit({ end: event.target.value })} />
        <button type="button" className={arrow} disabled={!later} aria-label="Later period" title="Later period" onClick={() => later && onPeriod(later)}>›</button>
      </div>
    </div>
  );
}
