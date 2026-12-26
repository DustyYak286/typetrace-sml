/**
 * Small per-browser preferences (last code, theme, "show all lines"). Storage
 * can be unavailable (private windows, blocked site data), so every access is
 * guarded and the app works without it.
 */
const PREFIX = 'typetrace.';

export function load(key: string): string | null {
  try {
    return window.localStorage.getItem(PREFIX + key);
  } catch {
    return null;
  }
}

export function save(key: string, value: string): void {
  try {
    window.localStorage.setItem(PREFIX + key, value);
  } catch {
    // Ignore: preferences are a convenience.
  }
}
