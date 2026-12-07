import type { AngleMode, WorkspaceMode } from '../types/math';

export interface SavedPrefsCookie {
  theme?: 'light' | 'dark';
  angleMode?: AngleMode;
  piGrid?: boolean;
  mode?: WorkspaceMode;
}

const THEME_COOKIE = 'omnicalc_theme';
const PREFS_COOKIE = 'omnicalc_prefs';
const ONE_YEAR_SEC = 365 * 24 * 3600;

export function getCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${escaped}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

export function setCookie(name: string, value: string, maxAgeSec = ONE_YEAR_SEC): void {
  if (typeof document === 'undefined') return;
  const secure = typeof window !== 'undefined' && window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${name}=${encodeURIComponent(value)}; Max-Age=${maxAgeSec}; Path=/; SameSite=Lax${secure}`;
}

export function readPrefsCookie(): SavedPrefsCookie {
  const result: SavedPrefsCookie = {};
  const themeVal = getCookie(THEME_COOKIE);
  if (themeVal === 'dark' || themeVal === 'light') {
    result.theme = themeVal;
  }
  const raw = getCookie(PREFS_COOKIE);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as SavedPrefsCookie;
      if (parsed.theme === 'dark' || parsed.theme === 'light') result.theme = parsed.theme;
      if (parsed.angleMode === 'rad' || parsed.angleMode === 'deg') result.angleMode = parsed.angleMode;
      if (typeof parsed.piGrid === 'boolean') result.piGrid = parsed.piGrid;
      if (parsed.mode === 'calculator' || parsed.mode === 'studio') result.mode = parsed.mode;
    } catch {
      // ignore malformed cookie
    }
  }
  return result;
}

export function writePrefsCookie(prefs: SavedPrefsCookie): void {
  if (prefs.theme === 'dark' || prefs.theme === 'light') {
    setCookie(THEME_COOKIE, prefs.theme);
  }
  const existing = readPrefsCookie();
  const merged: SavedPrefsCookie = { ...existing, ...prefs };
  setCookie(PREFS_COOKIE, JSON.stringify(merged));
}
