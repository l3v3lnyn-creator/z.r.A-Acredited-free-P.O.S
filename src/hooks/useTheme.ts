import { createContext, useContext } from "react";

export type ThemeName = "retail" | "restaurant" | "hospitality" | "pharmacy" | "mechanic" | "services";
export type Appearance = "light" | "dark";

export interface ThemeContextValue {
  currentTheme: ThemeName;
  appearance: Appearance;
  toggleAppearance: () => void;
  setAppearance: (a: Appearance) => void;
  cssVars: Record<string, string>;
}

export const ThemeContext = createContext<ThemeContextValue | null>(null);

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within ThemeProvider");
  return ctx;
}
