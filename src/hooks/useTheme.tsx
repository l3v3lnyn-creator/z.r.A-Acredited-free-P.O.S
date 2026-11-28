import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useBusinessMode } from "./useBusinessMode";

type ThemeName = "retail" | "restaurant" | "hospitality" | "pharmacy" | "mechanic" | "services";

interface ThemeContextValue {
  currentTheme: ThemeName;
  setTheme: (theme: ThemeName) => void;
  cssVars: Record<string, string>;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

// Default CSS variables for retail (fallback)
const defaultCssVars: Record<string, string> = {
  "--env-primary": "#10b981",
  "--env-primary-light": "#34d399",
  "--env-primary-dark": "#059669",
  "--env-gradient": "linear-gradient(135deg, #10b981 0%, #059669 100%)",
  "--env-glow": "rgba(16, 185, 129, 0.4)",
  "--env-ring": "rgba(16, 185, 129, 0.3)",
};

const themeCssVars: Record<string, Record<string, string>> = {
  retail: {
    "--env-primary": "#10b981",
    "--env-primary-light": "#34d399",
    "--env-primary-dark": "#059669",
    "--env-gradient": "linear-gradient(135deg, #10b981 0%, #059669 100%)",
    "--env-glow": "rgba(16, 185, 129, 0.4)",
    "--env-ring": "rgba(16, 185, 129, 0.3)",
  },
  restaurant: {
    "--env-primary": "#f59e0b",
    "--env-primary-light": "#fbbf24",
    "--env-primary-dark": "#d97706",
    "--env-gradient": "linear-gradient(135deg, #f59e0b 0%, #fb923c 50%, #f43f5e 100%)",
    "--env-glow": "rgba(245, 158, 11, 0.4)",
    "--env-ring": "rgba(245, 158, 11, 0.3)",
  },
  hospitality: {
    "--env-primary": "#0ea5e9",
    "--env-primary-light": "#38bdf8",
    "--env-primary-dark": "#0284c7",
    "--env-gradient": "linear-gradient(135deg, #0ea5e9 0%, #06b6d4 50%, #1e40af 100%)",
    "--env-glow": "rgba(14, 165, 233, 0.4)",
    "--env-ring": "rgba(14, 165, 233, 0.3)",
  },
  pharmacy: {
    "--env-primary": "#14b8a6",
    "--env-primary-light": "#2dd4bf",
    "--env-primary-dark": "#0d9488",
    "--env-gradient": "linear-gradient(135deg, #14b8a6 0%, #10b981 50%, #15803d 100%)",
    "--env-glow": "rgba(20, 184, 166, 0.4)",
    "--env-ring": "rgba(20, 184, 166, 0.3)",
  },
  mechanic: {
    "--env-primary": "#64748b",
    "--env-primary-light": "#94a3b8",
    "--env-primary-dark": "#475569",
    "--env-gradient": "linear-gradient(135deg, #64748b 0%, #475569 50%, #1e293b 100%)",
    "--env-glow": "rgba(100, 116, 139, 0.4)",
    "--env-ring": "rgba(100, 116, 139, 0.3)",
  },
  services: {
    "--env-primary": "#a855f7",
    "--env-primary-light": "#c084fc",
    "--env-primary-dark": "#7e22ce",
    "--env-gradient": "linear-gradient(135deg, #a855f7 0%, #d946ef 50%, #4f46e5 100%)",
    "--env-glow": "rgba(168, 85, 247, 0.4)",
    "--env-ring": "rgba(168, 85, 247, 0.3)",
  },
};

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { mode, getEnvMeta } = useBusinessMode();
  const [cssVars, setCssVars] = useState<Record<string, string>>(defaultCssVars);

  const currentMeta = getEnvMeta(mode);
  const themeKey = currentMeta.archetype;

  useEffect(() => {
    const vars = themeCssVars[themeKey] || defaultCssVars;
    setCssVars(vars);
    
    // Apply CSS variables to document root for global theming
    const root = document.documentElement;
    Object.entries(vars).forEach(([key, value]) => {
      root.style.setProperty(key, value);
    });
    
    // Add environment class for component-level styling
    document.body.classList.remove("env-retail", "env-restaurant", "env-hospitality", "env-pharmacy", "env-mechanic", "env-services");
    document.body.classList.add(`env-${themeKey}`);
  }, [themeKey]);

  // Sync with mode changes from other tabs/windows
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key && e.key.startsWith("pos.businessMode")) {
        setCssVars(prev => ({ ...prev }));
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  return (
    <ThemeContext.Provider value={{ currentTheme: themeKey, setTheme: () => {}, cssVars }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within ThemeProvider");
  return ctx;
}