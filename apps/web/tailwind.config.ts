import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "var(--canvas)",
        surface: "var(--surface)",
        elevated: "var(--elevated)",
        ink: "var(--ink)",
        "ink-secondary": "var(--ink-secondary)",
        "ink-muted": "var(--ink-muted)",
        accent: "var(--accent)",
        "accent-secondary": "var(--accent-secondary)",
        paid: "var(--status-paid)",
        pending: "var(--status-pending)",
        danger: "var(--status-danger)",
        neutral: "var(--status-neutral)",
        blue: "var(--blue)",
        "blue-deep": "var(--blue-deep)",
        red: "var(--red)",
        yellow: "var(--yellow)",
        green: "var(--green)",
      },
      borderColor: {
        hairline: "var(--hairline)",
        "hairline-strong": "var(--hairline-strong)",
      },
      fontFamily: {
        sans: ["Plus Jakarta Sans", "ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"],
        hand: ["Caveat", "Segoe Print", "cursive"],
        display: ["Archivo Black", "Plus Jakarta Sans", "ui-sans-serif", "sans-serif"],
      },
      borderRadius: {
        DEFAULT: "10px",
        md: "12px",
        lg: "16px",
        xl: "20px",
      },
      fontSize: {
        "2xs": ["11px", { lineHeight: "16px", letterSpacing: "0.02em" }],
      },
      boxShadow: {
        hard: "4px 4px 0 var(--ink)",
        "hard-sm": "2px 2px 0 var(--ink)",
      },
    },
  },
  plugins: [],
};

export default config;
