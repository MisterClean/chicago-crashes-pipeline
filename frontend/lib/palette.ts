"use client";
import { useSyncExternalStore } from "react";

/** Map paint needs literal colors; everything else reads the CSS variables. */
const LIGHT = {
  ramp: ["#fbdccb", "#f6b89b", "#ec8a68", "#d65640", "#aa282b", "#64101c"],
  killed: "#64101c", serious: "#b8322f", injured: "#f2a184", none: "#a4acb5",
  ink: "#14181d", surface: "#ffffff", outline: "#7a848f", mask: "#f3f4f6",
};
const DARK: typeof LIGHT = {
  ramp: ["#4c2522", "#7d322a", "#b0432f", "#e0653f", "#f69a70", "#ffd6b5"],
  killed: "#ffc9a3", serious: "#ea7350", injured: "#8a352c", none: "#5c6570",
  ink: "#eef1f4", surface: "#14181d", outline: "#78828d", mask: "#0c0f12",
};

const QUERY = "(prefers-color-scheme: dark)";
function subscribe(notify: () => void) {
  const media = window.matchMedia(QUERY);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
}
export function useDark() {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);
}
export const palette = (dark: boolean) => (dark ? DARK : LIGHT);
export type Palette = typeof LIGHT;
