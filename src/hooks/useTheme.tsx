import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useBusinessMode } from "./useBusinessMode";
import { environmentThemes } from "../views/SettingsView";

interface ThemeContextValue {
  currentTheme: keyof typeof environmentThemes;
  setTheme: (theme: keyof typeof environmentThemes) => void;
  cssVars: Record<string, string>;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { mode, getEnvMeta } = useBusinessMode();
  const [cssVars, setCssVars] = useState<Record<string, string>>({});
  const initialized = useRef(false);

  const currentMeta = getEnvMeta(mode);
  const themeKey = currentMeta.archetype as keyof typeof environmentThemes;

  useEffect(() => {
    const vars = environmentThemes[themeKey]?.cssVars || {};
    setCssVars(vars);
    
    // Apply CSS variables to document root for global theming
    const root = document.documentElement;
    Object.entries(vars).forEach(([key, value]) => {
      root.style.setProperty(key, value);
    });
    
    // Add environment class for component-level styling
    document.body.classList.remove(...Object.keys(environmentThemes).map(k => `env-${k}`));
    document.body.classList.add(`env-${themeKey}`);
    
    initialized.current = true;
  }, [themeKey]);

  // Sync with mode changes from other tabs/windows
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key && e.key.startsWith("pos.businessMode")) {
        // Force re-render by triggering a state update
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