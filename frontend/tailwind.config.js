/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        cl: {
          bg: "#0B1020",
          sidebar: "#101827",
          panel: "#151F32",
          secondary: "#1B2940",
          accent: "#8B7CFF",
          cyan: "#42C6D9",
          success: "#39C98A",
          warning: "#F5B94C",
          error: "#FF647C",
          text: "#F4F6FC",
          muted: "#9BA9BF",
          border: "#27354B",
        },
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "-apple-system", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "monospace"],
      },
    },
  },
  plugins: [],
};
