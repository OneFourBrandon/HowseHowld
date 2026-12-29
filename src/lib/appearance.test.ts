import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getTheme, resetAppearanceCache, setTheme, syncAppearance, THEME_KEY } from './appearance'

const root = document.documentElement
const chrome = () => document.querySelector('meta[name="theme-color"]')?.getAttribute('content')

describe('appearance', () => {
  beforeEach(() => {
    localStorage.clear()
    delete root.dataset.theme
    document.head.innerHTML = '<meta name="theme-color" content="#203f36">'
    resetAppearanceCache()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('is dark unless the page opened light', () => {
    expect(getTheme()).toBe('dark')
    resetAppearanceCache()
    root.dataset.theme = 'light'
    expect(getTheme()).toBe('light')
  })

  it('applies, colours the browser chrome and stores a new theme', () => {
    setTheme('light')
    expect(root.dataset.theme).toBe('light')
    expect(chrome()).toBe('#f3f1ed')
    expect(localStorage.getItem(THEME_KEY)).toBe('light')
    setTheme('dark')
    expect(chrome()).toBe('#121110')
  })

  it('brings the chrome in line on start without storing anything', () => {
    root.dataset.theme = 'light'
    syncAppearance()
    expect(chrome()).toBe('#f3f1ed')
    expect(localStorage.getItem(THEME_KEY)).toBeNull()
  })

  it('still changes for this visit when storage is off', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied') })
    setTheme('light')
    expect(getTheme()).toBe('light')
  })
})
