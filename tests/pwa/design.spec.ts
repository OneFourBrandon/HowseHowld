import { expect, test } from '@playwright/test'

// These run against the production build, where styles are separate files. The
// dev server injects them differently, so the end-to-end suite cannot see this.
test.use({ serviceWorkers: 'block' })

test('a fresh device opens styled and dark from a cold start', async ({ page }) => {
  await page.goto('/')
  await page.waitForLoadState('networkidle')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  // slate.css sets this on the root element, so it tells us the stylesheet is applied.
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--sl-loaded').trim())).toBe('1')
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#121110')
})
