import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

/** `contrast` is a high-contrast dark theme for shop-floor monitors and low-vision use. */
export type AppTheme = 'dark' | 'light' | 'contrast';

interface ThemeContextValue {
  theme: AppTheme;
  isLight: boolean;
  isHighContrast: boolean;
  setTheme: (next: AppTheme) => void;
  toggleTheme: () => void;
}

const THEME_STORAGE_KEY = 'turncam_theme_v1';

function readStoredTheme(): AppTheme {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'contrast') return raw;
  } catch {
    // Ignore storage access errors in restricted iframes
  }
  return 'dark';
}

function applyThemeToDocument(theme: AppTheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.toggle('dark', theme !== 'light');
  root.classList.toggle('contrast', theme === 'contrast');
  root.style.colorScheme = theme === 'light' ? 'light' : 'dark';
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'dark',
  isLight: false,
  isHighContrast: false,
  setTheme: () => {},
  toggleTheme: () => {},
});

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<AppTheme>(() => {
    const initial = readStoredTheme();
    applyThemeToDocument(initial);
    return initial;
  });

  useEffect(() => {
    applyThemeToDocument(theme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage write errors
    }
  }, [theme]);

  const setTheme = useCallback((next: AppTheme) => {
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      isLight: theme === 'light',
      isHighContrast: theme === 'contrast',
      setTheme,
      toggleTheme,
    }),
    [theme, setTheme, toggleTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
