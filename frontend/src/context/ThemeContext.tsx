import React, { createContext, useContext, useEffect, useState } from "react";

export type Palette = "editions" | "classic";
export type ThemeMode = "light" | "dark";

interface ThemeContextValue {
  palette: Palette;
  theme: ThemeMode;
  setPalette: (p: Palette) => void;
  setTheme: (t: ThemeMode) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  palette: "editions",
  theme: "light",
  setPalette: () => {},
  setTheme: () => {},
  toggleTheme: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [palette, setPaletteState] = useState<Palette>(() => {
    const saved = localStorage.getItem("mr_palette");
    return saved === "classic" ? "classic" : "editions";
  });
  const [theme, setThemeState] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem("mr_theme");
    return saved === "dark" ? "dark" : "light";
  });

  useEffect(() => {
    document.documentElement.setAttribute("data-palette", palette);
    localStorage.setItem("mr_palette", palette);
  }, [palette]);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("mr_theme", theme);
  }, [theme]);

  return (
    <ThemeContext.Provider
      value={{
        palette,
        theme,
        setPalette: setPaletteState,
        setTheme: setThemeState,
        toggleTheme: () => setThemeState((t) => (t === "light" ? "dark" : "light")),
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
