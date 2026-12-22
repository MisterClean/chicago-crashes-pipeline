"use client";
import type { LocationReportResponse } from "@/lib/api";
import { num, percent } from "@/lib/format";
import { Key, Section, StackBar } from "./ui";

const NAMES: Record<string, string> = { Pedestrian: "Walking", Cyclist: "Biking", Driver: "Driving", Passenger: "Riding as a passenger", "Other / unknown": "Other (scooters, wheelchairs, unknown)" };
const ORDER = Object.keys(NAMES);

export function Who({ report }: { report: LocationReportResponse }) {
  const rows = [...report.road_user_severity].sort((a, b) => ORDER.indexOf(a.road_user) - ORDER.indexOf(b.road_user))
    .map((r) => ({ ...r, severe: r.fatal + r.incapacitating, hurt: r.fatal + r.incapacitating + r.other_injury }));
  const people = rows.reduce((sum, r) => sum + r.people, 0);
  const severe = rows.reduce((sum, r) => sum + r.severe, 0);
  const max = Math.max(1, ...rows.map((r) => r.hurt));
  const outside = rows.filter((r) => r.road_user === "Pedestrian" || r.road_user === "Cyclist");
  const outsidePeople = outside.reduce((sum, r) => sum + r.people, 0);
  const outsideSevere = outside.reduce((sum, r) => sum + r.severe, 0);
  const s = report.summary;
  if (!people) return null;

  return (
    <Section title="Who gets hurt" intro={outsideSevere > 0 && severe >= 5 ? <>
      People walking or biking were {percent(outsidePeople, people)} of those involved in crashes, and <strong className="font-semibold text-ink">{percent(outsideSevere, severe)} of those killed or seriously injured</strong>.
    </> : undefined}>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead><tr>
            <th scope="col" className="th">How they were traveling</th><th scope="col" className="th">In a crash</th><th scope="col" className="th">Hurt</th><th scope="col" className="th">Killed or seriously injured</th>
          </tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.road_user}>
              <th scope="row" className="td w-1/2 font-normal">{NAMES[r.road_user] ?? r.road_user}
                <span className="mt-1.5 block"><StackBar max={max} height="h-2" parts={[{ tone: "killed", value: r.fatal }, { tone: "serious", value: r.incapacitating }, { tone: "injured", value: r.other_injury }]} /></span>
              </th>
              <td className="td">{num(r.people)}</td><td className="td">{num(r.hurt)}</td><td className="td font-semibold">{num(r.severe)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <div className="mt-3"><Key items={[{ tone: "killed", label: "Killed" }, { tone: "serious", label: "Seriously injured" }, { tone: "injured", label: "Other injury" }]} /></div>
      <p className="mt-4">
        Children under 18: <strong className="font-semibold">{num(s.children_hurt)}</strong> hurt, {num(s.children_severe)} of them killed or seriously injured.{" "}
        Adults 65 and older: <strong className="font-semibold">{num(s.seniors_hurt)}</strong> hurt, {num(s.seniors_severe)} killed or seriously injured.
      </p>
    </Section>
  );
}
