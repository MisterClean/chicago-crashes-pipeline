import type { LocationReportResponse } from "@/lib/api";
import { Section } from "./ui";

export function Method({ weights }: { weights: LocationReportResponse["severity_weights"] }) {
  const points = [["Each person killed", weights.fatal], ["Each person seriously injured", weights.serious], ["Each visible, less serious injury", weights.minor], ["Each possible injury", weights.possible], ["A crash with no reported injury", 1]] as const;
  return (
    <Section id="method" title="How we count">
      <div className="grid grid-cols-1 gap-x-12 gap-y-8 lg:grid-cols-2">
        <div>
          <h3 className="text-lg font-semibold">The severity score</h3>
          <p className="mt-2 max-w-[65ch]">Counting crashes alone treats a scraped bumper like a death. The score adds points for every person hurt, so places are ranked by harm.</p>
          <table className="mt-3 w-full max-w-md"><tbody>{points.map(([label, value]) => (
            <tr key={label}><th scope="row" className="td font-normal">{label}</th><td className="td font-semibold">{value}</td></tr>
          ))}</tbody></table>
          <p className="mt-3 max-w-[65ch] text-muted">The points are the square root of the federal cost of each outcome, compared with one damaged vehicle. Using the full cost would give one death the weight of about 1,100 minor crashes, and the map would only show where the last death happened. The square root keeps the same order and still shows the corners where people are hurt again and again.</p>
        </div>
        <div className="max-w-[65ch] space-y-4">
          <h3 className="text-lg font-semibold">What to keep in mind</h3>
          <p><strong className="font-semibold">Small numbers jump around.</strong> A ward may have two deaths one year and five the next with nothing changed on its streets. A change is highlighted only when it would happen by chance less than about 1 time in 20.</p>
          <p><strong className="font-semibold">Counts are not risk.</strong> A busy street has more crashes partly because more people use it. This report has no traffic, walking or biking volumes, so it can&rsquo;t calculate a rate.</p>
          <p><strong className="font-semibold">Some crashes are missing.</strong> Police records leave out crashes no one reported, and a few with no map location. Expressway crashes handled by the State Police are not in this data.</p>
          <p><strong className="font-semibold">Edges are blunt.</strong> Many ward and school boundaries run down the middle of a street. A crash there counts for whichever side the police mapped it to, so check the map along the border too.</p>
          <p><strong className="font-semibold">Records change.</strong> A death is added when someone dies from their injuries within 30 days. &ldquo;Seriously injured&rdquo; means an injury police called incapacitating. Counts by travel mode and age come from person records, which can differ slightly from crash totals.</p>
        </div>
      </div>
    </Section>
  );
}
