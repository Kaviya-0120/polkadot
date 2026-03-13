/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        display: ["Oxanium", "sans-serif"],
        mono:    ["IBM Plex Mono", "monospace"],
      },
      colors: {
        brand: {
          300: "#c4b5fd",
          400: "#a78bfa",
          500: "#8b5cf6",
          600: "#7c3aed",
          700: "#6d28d9",
          800: "#5b21b6",
          900: "#2e1065",
        },
      },
    },
  },
  plugins: [],
};
