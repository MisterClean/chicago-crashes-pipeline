// NEXT_PUBLIC_* values are embedded at build time. The Protomaps token is a
// browser-visible map credential, never a server API key.
const PROTOMAPS_KEY = process.env.NEXT_PUBLIC_PROTOMAPS_KEY;
const BASEMAP_STYLE_URL =
  process.env.NEXT_PUBLIC_BASEMAP_URL ||
  (PROTOMAPS_KEY
    ? `https://api.protomaps.com/styles/v4/light/en.json?key=${PROTOMAPS_KEY}`
    : "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json");

/** The default basemap has a dark twin; a configured style is used as given. */
export const basemapStyle = (dark: boolean) =>
  dark && !process.env.NEXT_PUBLIC_BASEMAP_URL && !PROTOMAPS_KEY
    ? "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json"
    : BASEMAP_STYLE_URL;

export const INITIAL_VIEW = { longitude: -87.6298, latitude: 41.8823, zoom: 13 };
export const MIN_ZOOM = 8;
export const MAX_ZOOM = 18;
