/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      // The header carries 8 nav tabs plus brand, store, location, sync and
      // account controls. It only has room for the roomy (2xl-style) variant
      // from ~1760px up; below that the compact variant is used.
      screens: {
        "3xl": "1900px",
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["Manrope", "Inter", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "monospace"],
      },
      colors: {
        ink: {
          50: "#f8f7f4", 100: "#f1efe9", 200: "#e5e1d8", 300: "#cec8bb",
          400: "#a49d8f", 500: "#7b7467", 600: "#5c574e", 700: "#45413a",
          800: "#2d2b27", 900: "#1b1a18", 950: "#11100f",
        },
        brand: {
          50: "#eef7f2", 100: "#d9eee2", 200: "#b4ddc8", 300: "#84c5a7",
          400: "#4fa77f", 500: "#2c8a62", 600: "#1c6f4f", 700: "#185b42",
          800: "#164b38", 900: "#133e2f", 950: "#08251b",
        },
        secondary: {
          50: "#f2f6fa", 100: "#e4edf5", 200: "#c6d9e8", 300: "#9dbed5",
          400: "#6f9fbd", 500: "#4f86a6", 600: "#3d6d8b", 700: "#345a72",
          800: "#2e4c60", 900: "#293f50", 950: "#192a38",
        },
        accent: {
          50: "#fbf6ec", 100: "#f5ead0", 200: "#ead3a1", 300: "#ddb86f",
          400: "#cfa04b", 500: "#b88a44", 600: "#9a6f35", 700: "#7c572d",
          800: "#67492a", 900: "#573e27", 950: "#332215",
        },
        success: {
          50: "#ecfdf5", 100: "#d1fae5", 200: "#a7f3d0", 300: "#6ee7b7",
          400: "#34d399", 500: "#10b981", 600: "#059669", 700: "#047857",
          800: "#065f46", 900: "#064e3b",
        },
        warning: {
          50: "#fffbeb", 100: "#fef3c7", 200: "#fde68a", 300: "#fcd34d",
          400: "#fbbf24", 500: "#f59e0b", 600: "#d97706", 700: "#b45309",
          800: "#92400e", 900: "#78350f",
        },
        error: {
          50: "#fef2f2", 100: "#fee2e2", 200: "#fecaca", 300: "#fca5a5",
          400: "#f87171", 500: "#ef4444", 600: "#dc2626", 700: "#b91c1c",
          800: "#991b1b", 900: "#7f1d1d",
        },
      },
      boxShadow: {
        card: "0 1px 2px rgba(24,22,18,0.03), 0 2px 8px -2px rgba(24,22,18,0.05)",
        "card-lg": "0 8px 28px -10px rgba(24,22,18,0.14), 0 2px 8px -2px rgba(24,22,18,0.05)",
        "card-xl": "0 24px 64px -20px rgba(24,22,18,0.22), 0 8px 24px -8px rgba(24,22,18,0.08)",
        pop: "0 18px 44px -16px rgba(24,22,18,0.32)",
        glow: "0 10px 28px -12px rgba(24,111,79,0.55)",
        "inner-sm": "inset 0 1px 2px rgba(24,22,18,0.04)",
        lux: "0 1px 2px rgba(24,22,18,0.04), 0 8px 24px -14px rgba(24,22,18,0.14)",
        "lux-lg": "0 2px 4px rgba(24,22,18,0.04), 0 24px 56px -22px rgba(24,22,18,0.24)",
        dock: "0 -12px 40px -20px rgba(24,22,18,0.22)",
        gold: "0 10px 30px -12px rgba(184,138,68,0.55)",
      },
      backgroundImage: {
        "gradient-brand": "linear-gradient(135deg, #2c8a62 0%, #133e2f 100%)",
        "gradient-brand-soft": "linear-gradient(135deg, rgba(44,138,98,0.09) 0%, rgba(19,62,47,0.03) 100%)",
        "gradient-gold": "linear-gradient(135deg, #ead3a1 0%, #b88a44 100%)",
        "gradient-ivory": "linear-gradient(180deg, #fffdfa 0%, #fbf9f4 100%)",
        "mesh-lux": "radial-gradient(1100px 520px at 12% -12%, rgba(44,138,98,0.10), transparent 62%), radial-gradient(900px 480px at 100% 0%, rgba(184,138,68,0.09), transparent 58%), linear-gradient(180deg, #f7f5ef 0%, #f4f1ea 100%)",
      },
    },
  },
  plugins: [],
};
