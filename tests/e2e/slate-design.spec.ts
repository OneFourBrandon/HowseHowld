import { expect, test, type Page } from '@playwright/test'

// The demo house keeps Toronto time, but its sample data is dated from the device's clock.
// On a device in another zone, such as CI in UTC, "today's" sample chore can fall on the
// household's tomorrow. These tests are about what today shows, so run them in the house's zone.
test.use({ timezoneId: 'America/Toronto' })
// playwright.config.ts starts every test on classic. Here a test starts on a fresh device.
test.use({ storageState: { cookies: [], origins: [] } })

const useSlate = (page: Page) => page.addInitScript(() => {
  localStorage.setItem('howsehowld:design', 'slate')
})

test('the new design is the default', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-design', 'slate')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  // This can be the first page a cold dev server compiles, so allow for that.
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible({ timeout: 15_000 })
})

test('the classic design is switched on and off from Settings and survives a reload', async ({ page }) => {
  await page.goto('/settings')
  const toggle = page.getByRole('switch', { name: 'Classic design' })
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await toggle.click()

  await expect(page.locator('html')).toHaveAttribute('data-design', 'classic')
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Classic design' })).toHaveAttribute('aria-checked', 'true')

  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-design', 'classic')
  await expect(page.getByRole('switch', { name: 'Classic design' })).toHaveAttribute('aria-checked', 'true')

  await page.getByRole('switch', { name: 'Classic design' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-design', 'slate')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Appearance' })).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Classic design' })).toHaveAttribute('aria-checked', 'false')

  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-design', 'slate')
})

test('the new design keeps its own theme', async ({ page }) => {
  await useSlate(page)
  await page.goto('/settings')
  await page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'Light' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
})

test('every page opens in the new design without the screen scrolling sideways', async ({ page }) => {
  await useSlate(page)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(String(error)))

  for (const [path, title, landmark] of [
    ['/', 'Overview', 'Needs you'],
    ['/chores', 'Chores', 'Coming up'],
    ['/money', 'Money', 'Your balance'],
    ['/calendar', 'Calendar', 'Imported calendars'],
    ['/driveway', 'Driveway', 'Upcoming exits'],
    ['/settings', 'Settings', 'Appearance'],
  ] as const) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
    await expect(page.getByRole('region', { name: landmark })).toBeVisible()
    // Wide tables and the driveway board may scroll inside their own panel; nothing else may stick out.
    const stickingOut = await page.evaluate(() => {
      const scrollsInside = (node: Element) => {
        for (let parent = node.parentElement; parent; parent = parent.parentElement) {
          if (/(auto|scroll)/.test(getComputedStyle(parent).overflowX) && parent.scrollWidth > parent.clientWidth) return true
        }
        return false
      }
      return [...document.querySelectorAll('.sl-app *:not(.sr-only)')]
        .filter(node => {
          const box = node.getBoundingClientRect()
          return box.width > 0 && box.right > window.innerWidth + 0.5 && !scrollsInside(node)
        })
        .map(node => `${node.tagName.toLowerCase()}.${String(node.className).slice(0, 60)}`)
    })
    expect(stickingOut, `${path} is wider than the screen`).toEqual([])
  }
  expect(errors).toEqual([])
})

test('a chore is finished from the list of things waiting on you', async ({ page }) => {
  await useSlate(page)
  await page.goto('/')
  const needsYou = page.getByRole('region', { name: 'Needs you' })
  await expect(needsYou.getByText('Stove & counters')).toBeVisible()
  await needsYou.getByRole('button', { name: 'Mark done' }).click()
  await expect(page.getByText('Task checked off. Nice work.')).toBeVisible()
  await expect(needsYou.getByText('Stove & counters')).toHaveCount(0)
})

test('New opens the right dialog on the right page', async ({ page }) => {
  await useSlate(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Shared purchase' }).click()
  await expect(page).toHaveURL(/\/money$/)
  await expect(page.getByRole('dialog', { name: 'Add a shared purchase' })).toBeVisible()
  await page.getByRole('button', { name: 'Close' }).click()

  await page.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Chore' }).click()
  await expect(page).toHaveURL(/\/chores$/)
  await expect(page.getByRole('dialog', { name: 'Create a chore' })).toBeVisible()
})

test('the calendar shows every kind of day and filters by layer', async ({ page }) => {
  await useSlate(page)
  await page.goto('/calendar')
  const day = page.getByRole('region', { name: 'Today' })
  await expect(day.getByText('Stove & counters')).toBeVisible()
  await expect(day.getByText('CSC 209 lecture')).toBeVisible()

  await page.getByRole('group', { name: 'Show on the calendar' }).getByRole('button', { name: 'Chores' }).click()
  await expect(day.getByText('Stove & counters')).toHaveCount(0)
  await expect(day.getByText('CSC 209 lecture')).toBeVisible()
})

test('a payment is deleted with a reason from the money page', async ({ page }) => {
  await useSlate(page)
  await page.goto('/money')
  await expect(page.getByText('Payment from Noah')).toBeVisible()
  await page.getByRole('button', { name: 'More for payment from Noah' }).click()
  await page.getByRole('menuitem', { name: 'Delete payment from Noah to Brandon' }).click()
  const dialog = page.getByRole('dialog', { name: 'Delete this payment?' })
  await dialog.getByRole('textbox', { name: 'Why are you deleting it?' }).fill('Recorded by mistake')
  await dialog.getByRole('button', { name: 'Delete payment' }).click()
  await expect(page.getByText('Payment from Noah')).toHaveCount(0)
  await expect(page.getByText('Payment deleted and balances updated.')).toBeVisible()
})

/** Whether a button can be tapped where it is: inside the screen and not under anything. */
const reachable = (page: Page, name: string) => page.getByRole('dialog').getByRole('button', { name, exact: true }).evaluate(async button => {
  // Let the sheet finish rising first.
  await Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {})))
  const box = button.getBoundingClientRect()
  const x = box.left + box.width / 2
  const y = box.top + box.height / 2
  return box.top >= 0 && box.bottom <= window.innerHeight && button.contains(document.elementFromPoint(x, y))
})

// On a short phone a long form scrolls inside its sheet, and its action row has to stay
// in reach. Slate does this with CSS that matches the shared dialogs' class names, so this
// fails loudly if either side changes them.
test('a long sheet keeps its actions in reach on a short phone', async ({ page }) => {
  await useSlate(page)
  await page.setViewportSize({ width: 390, height: 640 })

  // A standard dialog: slate pins its last row of actions to the bottom of the sheet.
  await page.goto('/driveway')
  await page.getByRole('button', { name: 'Schedule exit' }).first().click()
  const exit = page.getByRole('dialog', { name: 'Schedule exit' })
  await expect(exit).toBeVisible()
  expect(await exit.evaluate(sheet => sheet.scrollHeight > sheet.clientHeight)).toBe(true)
  expect(await reachable(page, 'Schedule exit')).toBe(true)
  await exit.evaluate(sheet => sheet.scrollTo({ top: sheet.scrollHeight / 2 }))
  expect(await reachable(page, 'Schedule exit')).toBe(true)
  await page.keyboard.press('Escape')
  await expect(exit).toHaveCount(0)

  // The purchase dialog pins its own footer; slate leaves that alone.
  await page.goto('/money')
  await page.getByRole('button', { name: 'Add purchase' }).click()
  await expect(page.getByRole('dialog', { name: 'Add a shared purchase' })).toBeVisible()
  expect(await reachable(page, 'Post purchase')).toBe(true)
})

// A sheet is position: fixed, and the shared dialogs render where they are opened, inside a
// card. Anything on that card that makes a containing block (a transform left behind by the
// entrance animation, a filter, contain, will-change) would trap the sheet inside the card.
const sheetCoversScreen = async (page: Page, dialog: string, action: string) => {
  const sheet = page.getByRole('dialog', { name: dialog })
  await expect(sheet).toBeVisible()
  const cover = await sheet.evaluate(node => {
    const backdrop = node.closest('.modal-backdrop') ?? node
    const box = backdrop.getBoundingClientRect()
    return { x: box.x, y: box.y, width: box.width, height: box.height, vw: window.innerWidth, vh: window.innerHeight }
  })
  expect(cover, `${dialog} covers the screen`).toEqual({ x: 0, y: 0, width: cover.vw, height: cover.vh, vw: cover.vw, vh: cover.vh })
  expect(await reachable(page, action), `${action} can be tapped`).toBe(true)
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
}

const sheetsOpenOverThePage = async (page: Page) => {
  await page.goto('/chores')
  // Opened from part way down the page, where a trapped sheet would scroll away with its card.
  const cover = page.getByRole('button', { name: /^Cover chore: / }).first()
  await cover.scrollIntoViewIfNeeded()
  await page.evaluate(() => window.scrollBy(0, 40))
  await cover.click()
  await sheetCoversScreen(page, 'Cover this chore', 'Claim chore')

  await page.goto('/calendar')
  await page.getByRole('button', { name: 'Add class' }).first().click()
  await sheetCoversScreen(page, 'Add a class', 'Save my schedule')
}

test('sheets opened from inside a card cover the whole phone screen', async ({ page }) => {
  await useSlate(page)
  await sheetsOpenOverThePage(page)
})

test.describe('on a desktop screen', () => {
  test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false })

  test('sheets opened from inside a card cover the whole window', async ({ page }) => {
    await useSlate(page)
    await sheetsOpenOverThePage(page)
  })
})

test('hovering a day in Who did what names its chores', async ({ page }) => {
  await useSlate(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/chores')
  const grid = page.getByRole('region', { name: 'Who did what' })
  const cell = grid.locator('.sl-wgrid-cell[tabindex]').first()
  await expect(cell).toBeVisible({ timeout: 15_000 })
  await cell.scrollIntoViewIfNeeded()
  await cell.hover()
  const tip = page.getByRole('tooltip')
  await expect(tip).toBeVisible()
  await expect(tip.locator('li').first()).not.toBeEmpty()
  await page.mouse.move(0, 0)
  await expect(tip).toBeHidden()
})
