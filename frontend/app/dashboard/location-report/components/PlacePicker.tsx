"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";

export interface PlaceOption { id: string; label: string; }

/** Type-to-filter list. There are 358 school areas; a plain menu is unusable. */
export function PlacePicker({ options, value, loading, noun, onChange }: {
  options: PlaceOption[]; value: string | null; loading: boolean; noun: string; onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const id = useId();
  const list = useRef<HTMLUListElement>(null);
  const selected = options.find((option) => option.id === value)?.label ?? "";

  const matches = useMemo(() => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    const found = options.filter((option) => words.every((word) => option.label.toLowerCase().includes(word)));
    // Typing "2" should offer Ward 2 before Ward 12.
    const last = words[words.length - 1];
    const exact = (option: PlaceOption) => option.label.toLowerCase().split(/\s+/).includes(last ?? "");
    return last ? [...found.filter(exact), ...found.filter((option) => !exact(option))] : found;
  }, [options, text]);

  useEffect(() => {
    if (open) list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const show = () => {
    setText("");
    setActive(Math.max(0, options.findIndex((option) => option.id === value)));
    setOpen(true);
  };
  const choose = (option: PlaceOption | undefined) => {
    if (!option) return;
    setOpen(false);
    onChange(option.id);
  };

  return (
    <div className="relative w-full sm:w-64">
      <input
        role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" aria-label={`Choose from ${noun}`}
        aria-activedescendant={open && matches[active] ? `${id}-${active}` : undefined}
        className="field w-full pr-8" autoComplete="off" spellCheck={false}
        placeholder={loading ? "Loading…" : open && selected ? selected : `Search ${options.length} ${noun}`}
        disabled={loading || !options.length}
        value={open ? text : selected}
        onFocus={show} onClick={() => { if (!open) show(); }} onBlur={() => setOpen(false)}
        onChange={(event) => { setText(event.target.value); setActive(0); setOpen(true); }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!open) return show();
            setActive((i) => Math.min(matches.length - 1, Math.max(0, i + (event.key === "ArrowDown" ? 1 : -1))));
          } else if (event.key === "Enter" && open) {
            event.preventDefault();
            choose(matches[active]);
          } else if (event.key === "Escape") setOpen(false);
        }}
      />
      <svg aria-hidden viewBox="0 0 12 12" className="pointer-events-none absolute right-3 top-3.5 h-3 w-3 text-muted"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
      {open && (
        <ul ref={list} id={`${id}-list`} role="listbox" aria-label={noun}
          className="absolute z-40 mt-1 max-h-80 w-full min-w-64 overflow-auto rounded border border-strong bg-page py-1 shadow-lg">
          {matches.map((option, i) => (
            <li key={option.id} id={`${id}-${i}`} role="option" aria-selected={option.id === value}
              onMouseDown={(event) => { event.preventDefault(); choose(option); }} onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-3 py-1.5 text-[15px] ${i === active ? "bg-panel" : ""} ${option.id === value ? "font-semibold" : ""}`}>
              {option.label}
            </li>
          ))}
          {!matches.length && <li className="px-3 py-2 text-[15px] text-muted">Nothing matches “{text}”.</li>}
        </ul>
      )}
    </div>
  );
}
