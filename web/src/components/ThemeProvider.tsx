'use client';

import { createContext, useContext, useEffect, useState } from 'react';

type Theme = 'dark' | 'light';

interface ThemeContextValue {
  theme: Theme;
  toggle: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({ theme: 'dark', toggle: () => {} });

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

function readTheme(): Theme {
  if (typeof document !== 'undefined') {
    const attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'light' || attr === 'dark') return attr;
  }
  if (typeof localStorage !== 'undefined') {
    const stored = localStorage.getItem('voice-agent-theme');
    if (stored === 'light' || stored === 'dark') return stored;
  }
  if (typeof window !== 'undefined') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'dark';
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  // null until mounted: the server can't know the theme, so the first client
  // render must also say 'dark' or anything reading `theme` (the AppShell
  // toggle's icon and aria-label) fails hydration for light-mode users. The
  // page itself is already painted correctly by the pre-paint script on
  // <html>; this only syncs React's copy after hydration.
  const [theme, setTheme] = useState<Theme | null>(null);

  useEffect(() => {
    setTheme(readTheme());
  }, []);

  useEffect(() => {
    // Skip the pre-mount null so it can't stomp the pre-paint script's choice.
    if (!theme) return;
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('voice-agent-theme', theme);
  }, [theme]);

  return (
    <ThemeContext.Provider
      value={{
        theme: theme ?? 'dark',
        toggle: () => setTheme((t) => ((t ?? 'dark') === 'dark' ? 'light' : 'dark')),
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}
