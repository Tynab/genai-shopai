import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts,jsx,tsx,mdx}"
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          // Đủ tương phản 4.5:1 với chữ trắng và nền trắng (WCAG AA).
          orange: "#c93a1d",
          "orange-dark": "#a93018",
          teal: "#0f766e",
          ink: "#182230",
          soft: "#f6f7fb"
        }
      },
      boxShadow: {
        panel: "0 18px 50px rgba(15, 23, 42, 0.14)"
      }
    }
  },
  plugins: []
};

export default config;

