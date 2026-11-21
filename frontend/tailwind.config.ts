import type { Config } from "tailwindcss";

// Blue/white theme (Sam's call). One semantic token scale so every future
// page pulls from `deskly-*` instead of raw Tailwind blues scattered
// through the codebase — changing the brand blue later is a one-line edit
// here, not a find-and-replace across every component.
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        deskly: {
          50: "#eff6ff",
          100: "#dbeafe",
          200: "#bfdbfe",
          300: "#93c5fd",
          400: "#60a5fa",
          500: "#3b82f6",
          600: "#2563eb", // primary brand blue
          700: "#1d4ed8",
          800: "#1e40af",
          900: "#1e3a8a"
        }
      }
    }
  },
  plugins: []
} satisfies Config;
