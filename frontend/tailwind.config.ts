import type { Config } from "tailwindcss";

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#f4f6f3",
        ink: "#18231f",
        forest: "#175d48",
        line: "#e3e8e3",
        sidebar: "#17241f",
      },
      fontFamily: {
        sans: ["DM Sans", "sans-serif"],
        display: ["Manrope", "sans-serif"],
      },
      boxShadow: {
        panel: "0 12px 32px rgba(21, 38, 31, 0.06)",
      },
    },
  },
  plugins: [],
} satisfies Config;