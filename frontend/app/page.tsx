import Link from "next/link";

const REPORT = "/dashboard/location-report";

export default function Home() {
  return (
    <div className="mx-auto max-w-[1320px] px-4 py-20 sm:px-6">
      <h1 className="max-w-[20ch] text-4xl font-bold leading-tight sm:text-5xl">
        See who is being hurt on the streets near you
      </h1>
      <p className="mt-5 max-w-[60ch] text-lg text-muted">
        Pick a ward, a school area, a police beat or a single corner. The report shows every crash
        police recorded there, where the worst of it happens, and what has changed since last year.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Link href={REPORT} className="inline-flex h-12 items-center rounded bg-ink px-5 text-lg font-semibold text-page">Open the report</Link>
        <Link href={`${REPORT}?range=7d`} className="inline-flex h-12 items-center rounded border border-strong px-5 text-lg font-medium hover:bg-panel">See the latest week</Link>
      </div>
    </div>
  );
}
