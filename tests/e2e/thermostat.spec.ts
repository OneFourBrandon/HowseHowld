import { expect, test, type Page } from '@playwright/test'

// Start on a fresh device: the new design, and a thermostat nobody has touched.
test.use({ storageState: { cookies: [], origins: [] } })
// Without a graphics card every frame of the picture is drawn by the processor. The page times its
// first frames and gives a machine that slow the plain page instead, which takes a few seconds and
// longer with several at once: one page at a time, and time for it to arrive.
test.describe.configure({ mode: 'serial', timeout: 120_000 })

/**
 * The page draws a picture where the device can and lays the same controls out
 * as a plain column where it cannot. A test machine may be either, so these
 * go to a chapter the way a person would in whichever one they got.
 */
async function openChapter(page: Page, name: string) {
  const chapters = page.getByRole('navigation', { name: 'Chapters' })
  if (await chapters.count()) await chapters.getByRole('button', { name, exact: true }).click()
  const chapter = page.getByRole('region', { name, exact: true })
  await expect(chapter).not.toHaveAttribute('inert', { timeout: 30_000 })
  return chapter
}

async function openThermostat(page: Page) {
  // The clock stands still, so the schedule cannot move to its next period and drop a hold mid-test.
  await page.clock.setFixedTime(new Date())
  await page.goto('/')
  // The phone dock and the desktop rail both carry the tab; one of them is showing.
  await page.getByRole('link', { name: 'Thermostat' }).filter({ visible: true }).first().click()
  await expect(page).toHaveURL(/\/thermostat$/)
  // Building the world and compiling its shaders takes a while on a machine without a graphics card.
  await expect(page.locator('.th-root[data-ready]')).toBeVisible({ timeout: 60_000 })
  await expect(page.getByRole('region', { name: 'Now', exact: true }).getByText(/This is a preview/)).toBeVisible({ timeout: 20_000 })
}

test('the thermostat opens from its tab, fits the screen and leads back to the house', async ({ page }) => {
  await openThermostat(page)
  await expect(page.locator('html')).toHaveClass(/th-active/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)

  await page.getByRole('link', { name: 'Back to The Maple House' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.locator('html')).not.toHaveClass(/th-active/)
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()
})

test('a temperature set by hand holds, shows in the summary and survives a reload', async ({ page }) => {
  await openThermostat(page)
  const temperature = await openChapter(page, 'Temperature')
  const slider = temperature.getByRole('slider', { name: 'Temperature' })
  const before = Number(await slider.inputValue())
  // The schedule may already have the house at its warmest; go whichever way there is room.
  const raise = before < 25.5
  await temperature.getByRole('button', { name: raise ? 'Raise the temperature' : 'Lower the temperature' }).click()
  const after = before + (raise ? 0.5 : -0.5)
  await expect(slider).toHaveValue(String(after))
  await expect(temperature.getByRole('button', { name: 'Go back to the schedule' })).toBeVisible()

  const summary = await openChapter(page, 'Summary')
  await expect(summary.getByRole('button', { name: /Temperature.*held by hand/ })).toBeVisible()

  await page.reload()
  await expect(page.locator('.th-root[data-ready]')).toBeVisible({ timeout: 60_000 })
  const again = await openChapter(page, 'Temperature')
  await expect(again.getByRole('slider', { name: 'Temperature' })).toHaveValue(String(after))
})

test('mode, rooms and away are set from their own chapters', async ({ page }) => {
  await openThermostat(page)
  const mode = await openChapter(page, 'Mode')
  await mode.getByText('Cool', { exact: true }).click()
  await expect(mode.getByRole('radio', { name: /^Cool/ })).toBeChecked()

  const rooms = await openChapter(page, 'Rooms')
  const kitchen = rooms.getByRole('switch', { name: 'Heat the kitchen' })
  await kitchen.click()
  await expect(kitchen).toHaveAttribute('aria-checked', 'false')

  const away = await openChapter(page, 'Away')
  await away.getByRole('switch', { name: 'Away' }).click()

  const summary = await openChapter(page, 'Summary')
  await expect(summary.getByRole('button', { name: /Mode.*Cool/ })).toBeVisible()
  await expect(summary.getByRole('button', { name: /Rooms.*5 of 6 heated/ })).toBeVisible()
  await expect(summary.getByRole('button', { name: /Away.*On, holding/ })).toBeVisible()
})
