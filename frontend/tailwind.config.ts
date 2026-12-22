import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{js,ts,jsx,tsx,mdx}", "./components/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        page: "var(--page)",
        panel: "var(--panel)",
        ink: "var(--ink)",
        muted: "var(--muted)",
        rule: "var(--rule)",
        strong: "var(--rule-strong)",
        action: "var(--action)",
        killed: "var(--killed)",
        serious: "var(--serious)",
        injured: "var(--injured)",
        none: "var(--none)",
        bar: "var(--bar)",
        better: "var(--better)",
        worse: "var(--worse)",
      },
      fontFamily: { sans: ["Overpass Variable", "system-ui", "-apple-system", "Segoe UI", "sans-serif"] },
      borderRadius: { DEFAULT: "4px" },
    },
  },
  plugins: [],
};

export default config;
