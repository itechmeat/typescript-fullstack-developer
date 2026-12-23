import { createContext, useContext, type ReactNode } from "react";

const ThemeContext = createContext("light");

export function ThemeProvider({ theme, children }: { theme: string; children: ReactNode }) {
  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
