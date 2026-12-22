"use client";
import type { ReactNode } from "react";

export function Section({ id, title, intro, controls, children }: {
  id?: string; title: string; intro?: ReactNode; controls?: ReactNode; children: ReactNode;
}) {
  return (
    <section id={id} className="mt-14 scroll-mt-20">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
        <div className="max-w-[68ch]">
          <h2 className="text-2xl font-bold">{title}</h2>
          {intro && <div className="mt-1 text-muted">{intro}</div>}
        </div>
        {controls}
      </div>
      {children}
    </section>
  );
}

/** One choice from a few. Radio semantics give arrow-key movement for free. */
export function Choice<T extends string>({ label, value, options, onChange, name }: {
  label: string; name: string; value: T; options: readonly { id: T; label: string }[]; onChange: (value: T) => void;
}) {
  return (
    <fieldset className="no-print min-w-0">
      <legend className="sr-only">{label}</legend>
      <div className="inline-flex flex-wrap rounded border border-strong">
        {options.map((option) => (
          <label key={option.id} className="relative -ml-px cursor-pointer border-l border-strong first:ml-0 first:border-l-0">
            <input type="radio" name={name} value={option.id} checked={value === option.id}
              onChange={() => onChange(option.id)} className="peer absolute inset-0 cursor-pointer opacity-0" />
            <span className="flex h-[38px] items-center whitespace-nowrap px-3 text-[15px] text-ink peer-checked:bg-ink peer-checked:font-medium peer-checked:text-page peer-hover:bg-panel peer-checked:peer-hover:bg-ink peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-action">
              {option.label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export type Severity = "killed" | "serious" | "injured" | "none";
export const FILL: Record<Severity, string> = {
  killed: "bg-killed", serious: "bg-serious", injured: "bg-injured", none: "bg-none",
};

/** Parts of a whole, separated by the page color rather than by strokes. */
export function StackBar({ parts, max, label, height = "h-2.5" }: {
  parts: { tone: Severity; value: number }[]; max: number; label?: string; height?: string;
}) {
  const shown = parts.filter((part) => part.value > 0);
  const total = shown.reduce((sum, part) => sum + part.value, 0);
  return (
    <div className={`flex gap-[2px] ${height}`} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}
      style={{ width: `${max ? Math.max(0.5, (100 * total) / max) : 0}%` }}>
      {shown.map((part, i) => (
        <span key={part.tone} className={`${FILL[part.tone]} ${i === shown.length - 1 ? "rounded-r" : ""}`} style={{ flexGrow: part.value, flexBasis: 0 }} />
      ))}
    </div>
  );
}

export function Key({ items }: { items: { tone: Severity; label: string }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
      {items.map((item) => (
        <li key={item.tone} className="flex items-center gap-1.5"><span className={`h-2.5 w-2.5 rounded-sm ${FILL[item.tone]}`} aria-hidden />{item.label}</li>
      ))}
    </ul>
  );
}
