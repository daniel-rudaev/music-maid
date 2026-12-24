/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        maid: {
          // The tokens of docs/21-design.md.
          page: '#e3eae3',
          screen: '#f2f6f0',
          card: '#ffffff',
          green: '#1e6b4f',
          ink: '#1b241d',
          // Working defaults, not tokens: the design still leaves these open.
          alert: '#b3261e',
          muted: '#55625a',
        },
      },
      fontFamily: {
        display: ['"Bricolage Grotesque"', 'sans-serif'],
        ui: ['"Instrument Sans"', 'sans-serif'],
      },
      fontSize: {
        // Working defaults too: section labels and text inputs.
        label: ['0.75rem', '1rem'],
        field: ['1rem', '1.5rem'],
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};
