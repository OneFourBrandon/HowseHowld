import { useSyncExternalStore } from 'react'

/** Light or dark is a per-device preference. The app was drawn dark first, so dark is the default. */
export type Theme = 'light' | 'dark'

/** Named after the design it was introduced with. Kept so devices keep their choice. */
export const THEME_KEY = 'howsehowld:slate-theme'

const CHROME: Record<Theme, string> = { dark: '#121110', light: '#f3f1ed' }

function store(theme: Theme) {
  try {
    localStorage.setItem(THEME_KEY, theme)
  } catch {
    // Storage may be disabled. The choice still applies for this visit.
  }
}

/** index.html applies the stored theme before first paint, so the document is the source of truth. */
const fromDocument = (): Theme => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark')

let current: Theme | null = null
const listeners = new Set<() => void>()

function apply(theme: Theme) {
  document.documentElement.dataset.theme = theme
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', CHROME[theme])
  current = theme
  for (const listener of listeners) listener()
}

export function getTheme(): Theme {
  current ??= fromDocument()
  return current
}

export function setTheme(theme: Theme) {
  store(theme)
  apply(theme)
}

/** Called once as the app starts, to bring the browser chrome colour in line with the theme. */
export function syncAppearance() {
  apply(fromDocument())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, getTheme, getTheme)
}

/** Test seam: forget the cached choice so the next read comes from the document. */
export function resetAppearanceCache() {
  current = null
}
