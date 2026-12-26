import { useEffect, useState } from 'react';
import { load, save } from './storage';

export type ThemeChoice = 'system' | 'light' | 'dark';

const NEXT: Record<ThemeChoice, ThemeChoice> = { system: 'dark', dark: 'light', light: 'system' };

function initial(): ThemeChoice {
  const saved = load('theme');
  return saved === 'light' || saved === 'dark' ? saved : 'system';
}

/** Light, dark, or follow the system; stored per browser, applied as <html data-theme>. */
export function useTheme(): [ThemeChoice, () => void] {
  const [theme, setTheme] = useState<ThemeChoice>(initial);
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') delete root.dataset.theme;
    else root.dataset.theme = theme;
    save('theme', theme);
  }, [theme]);
  return [theme, () => setTheme((t) => NEXT[t])];
}
