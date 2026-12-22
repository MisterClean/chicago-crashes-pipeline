"use client";
import { useEffect, useRef, useState } from "react";
import { exportLocationReport, type LocationReportDataset, type LocationReportRequest } from "@/lib/api";

const DATASETS: { id: LocationReportDataset; label: string }[] = [
  { id: "crashes", label: "Crashes" }, { id: "people", label: "People" }, { id: "vehicles", label: "Vehicles" }, { id: "vision_zero", label: "Vision Zero deaths" },
];

export function Actions({ request }: { request: LocationReportRequest }) {
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  const [open, setOpen] = useState(false);
  const [datasets, setDatasets] = useState(DATASETS.map((d) => d.id));
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open]);

  const copy = async () => {
    try { await navigator.clipboard.writeText(window.location.href); setCopied("done"); } catch { setCopied("failed"); }
    setTimeout(() => setCopied("idle"), 2500);
  };
  const download = async () => {
    setBusy(true);
    setError(null);
    try { window.location.assign(await exportLocationReport({ ...request, datasets }, apiKey)); }
    catch (err) { setError(err instanceof Error ? err.message : "The export failed. Try again."); }
    finally { setBusy(false); }
  };

  return (
    <div ref={root} className="no-print relative flex gap-2">
      <button type="button" className="button" onClick={copy}><span aria-live="polite">{copied === "done" ? "Link copied" : copied === "failed" ? "Copy the address bar" : "Copy link"}</span></button>
      <button type="button" className="button" onClick={() => window.print()}>Print</button>
      <button type="button" className="button" aria-expanded={open} onClick={() => setOpen(!open)}>Download data</button>
      {open && (
        <div className="absolute right-0 top-12 z-20 w-72 rounded border border-strong bg-page p-4 shadow-lg">
          <fieldset>
            <legend className="font-semibold">Records to include</legend>
            {DATASETS.map((d) => (
              <label key={d.id} className="mt-2 flex items-center gap-2">
                <input type="checkbox" className="h-4 w-4 accent-[var(--ink)]" checked={datasets.includes(d.id)}
                  onChange={(event) => setDatasets((list) => (event.target.checked ? [...list, d.id] : list.filter((item) => item !== d.id)))} />{d.label}
              </label>
            ))}
          </fieldset>
          <label className="mt-4 block text-[15px]">API key, if this site asks for one
            <input type="password" autoComplete="off" className="field mt-1 w-full" value={apiKey} onChange={(event) => setApiKey(event.target.value)} />
          </label>
          {error && <p role="alert" className="mt-2 text-[15px] text-worse">{error}</p>}
          <button type="button" disabled={busy || !datasets.length} onClick={download} className="mt-4 h-10 w-full rounded bg-ink font-medium text-page disabled:opacity-50">{busy ? "Preparing files…" : "Download ZIP"}</button>
        </div>
      )}
    </div>
  );
}
