import { expect, test, type Locator, type Page } from '@playwright/test'

// The demo has no API key, so it reads every photo as this receipt (src/data/demoReceipt.ts).
const receipt = 'tests/e2e/fixtures/receipt.png'

async function scan(page: Page) {
  await page.goto('/money')
  await page.getByRole('button', { name: 'Scan receipt' }).click()
  const dialog = page.getByRole('dialog', { name: 'Scan a receipt' })
  await dialog.locator('input[type="file"]').first().setInputFiles(receipt)
  await expect(dialog.getByRole('heading', { name: 'Items' })).toBeVisible()
  return dialog
}

/** A quick flick by hand, about 150 ms: the page gets to draw along the way, but not after the last move. */
async function drag(page: Page, from: Locator, to: Locator) {
  await to.scrollIntoViewIfNeeded()
  const start = (await from.boundingBox())!
  const end = (await to.boundingBox())!
  const x = start.x + start.width / 2
  const y = start.y + start.height / 2
  const steps = 8
  await page.mouse.move(x, y)
  await page.mouse.down()
  for (let step = 1; step <= steps; step += 1) {
    await page.waitForTimeout(16)
    await page.mouse.move(x + (end.x + end.width / 3 - x) * step / steps, y + (end.y + end.height / 2 - y) * step / steps)
  }
  await page.mouse.up()
  // dnd-kit ignores clicks for 50 ms after a drop, so that the drop is not also a tap.
  await page.waitForTimeout(80)
}

for (const design of ['classic', 'slate']) {
  test(`the admin scans a receipt and splits it by item in the ${design} design`, async ({ page }) => {
    await page.addInitScript(value => localStorage.setItem('howsehowld:design', value), design)
    const dialog = await scan(page)
    const people = dialog.getByRole('group', { name: /^(People|Who shares)/ })
    const person = (name: string) => people.getByRole('button', { name })
    const box = (name: string) => dialog.locator('[data-item]').filter({ visible: true }).and(dialog.getByRole('button', { name }))

    // The boxes sit on the photo, over the lines they belong to.
    const photo = (await dialog.getByRole('img', { name: 'Your receipt' }).boundingBox())!
    const milk = (await box('Milk 2%').boundingBox())!
    expect((milk.y - photo.y) / photo.height).toBeCloseTo(0.17, 1)
    await expect(dialog.getByRole('button', { name: /^Post/ })).toBeDisabled()
    for (const control of [person('Noah'), person('Everyone'), dialog.getByRole('button', { name: 'Start' })]) {
      const edge = (await control.boundingBox())!
      expect(edge.x + edge.width).toBeLessThanOrEqual(page.viewportSize()!.width)
    }

    // Drag one person, then a second, onto the same box.
    await drag(page, person('Maya'), box('Milk 2%'))
    await expect(box('Milk 2%')).toHaveAccessibleName('Milk 2%, $5.49, Maya')
    await drag(page, person('Liam'), box('Milk 2%'))
    await expect(box('Milk 2%')).toHaveAccessibleName('Milk 2%, $5.49, Maya, Liam')

    // Or tap the box, then the people.
    await box('Dish soap').click()
    await expect(box('Dish soap')).toHaveAttribute('aria-pressed', 'true')
    await person('Noah').click()
    await expect(box('Dish soap')).toHaveAccessibleName('Dish soap, $3.99, Noah')
    await expect(box('Chicken thighs')).toHaveAccessibleName('Chicken thighs, $11.00, nobody yet')

    await dialog.getByRole('button', { name: 'Split the other 4 between everyone' }).click()
    // After 5% off: half the milk is 2.608, a quarter of the other four (with the bulbs' tax) 8.570, the soap with tax 4.285.
    await expect(dialog.getByTestId('share-member-maya')).toHaveText('$11.18')
    await expect(dialog.getByTestId('share-member-noah')).toHaveText('$12.85')
    await expect(dialog.getByTestId('share-member-brandon')).toHaveText('$8.57')
    expect(await dialog.locator('[data-row]').evaluateAll(rows => rows.every(row => {
      const { left, right } = row.getBoundingClientRect()
      return left >= 0 && right <= innerWidth
    }))).toBe(true)

    await dialog.getByRole('button', { name: 'Post $43.78' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('button', { name: 'View breakdown for Maple Market' })).toBeVisible()
  })
}

test('a wrong price is caught against the total and can be fixed', async ({ page }) => {
  const dialog = await scan(page)
  await dialog.getByRole('button', { name: 'Split all of them between everyone' }).click()
  await dialog.getByRole('button', { name: 'Edit Sourdough' }).click()
  await dialog.getByRole('textbox', { name: 'Price of Sourdough' }).fill('16.51')
  await expect(dialog.getByRole('alert')).toContainText('come to $53.78, but the total is $43.78')
  await expect(dialog.getByRole('button', { name: /^Post/ })).toBeDisabled()
  await dialog.getByRole('button', { name: 'Use $53.78' }).click()
  await expect(dialog.getByRole('button', { name: 'Post $53.78' })).toBeEnabled()
})

test('a guessed name shows the printed line and is settled by renaming it', async ({ page }) => {
  const dialog = await scan(page)
  const bulbs = dialog.locator('[data-row]').filter({ hasText: 'LED BULB 4PK' })
  await expect(bulbs).toContainText('Light bulbs')
  await expect(bulbs).toContainText('Best guess')
  await dialog.getByRole('button', { name: 'Edit Light bulbs' }).click()
  await bulbs.getByLabel('Name').fill('Desk lamp bulbs')
  await expect(bulbs).not.toContainText('Best guess')
  await expect(bulbs).toContainText('LED BULB 4PK')
})

test('closing a scanned receipt asks before losing it', async ({ page }) => {
  const dialog = await scan(page)
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(dialog.getByText('Throw away this receipt?')).toBeVisible()
  await dialog.getByRole('button', { name: 'Keep going' }).click()
  await dialog.getByRole('button', { name: 'Close' }).click()
  await dialog.getByRole('button', { name: 'Throw away' }).click()
  await expect(dialog).toBeHidden()
})

test('the admin saves an OpenRouter key and scanning asks for one when it is gone', async ({ page }) => {
  await page.goto('/settings')
  await page.getByLabel('AI provider').selectOption('openrouter')
  const key = page.getByLabel('OpenRouter API key')
  const form = page.locator('form').filter({ has: key })
  await key.fill('sk-ant-wrong-provider')
  await expect(form.getByRole('button', { name: 'Save' })).toBeDisabled()
  await key.fill('sk-or-v1-abcdefghijklmnop1234')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(key).toHaveAttribute('placeholder', 'Saved, ends in 1234')
  await expect(key).toHaveValue('')
  await form.getByRole('button', { name: 'Remove OpenRouter key' }).click()
  await expect(key).toHaveAttribute('placeholder', 'sk-or-…')
  await page.getByRole('link', { name: /Money/ }).last().click()
  await page.getByRole('button', { name: 'Scan receipt' }).click()
  await expect(page.getByRole('dialog', { name: 'Scan a receipt' }).getByLabel('OpenRouter API key')).toBeVisible()
})
