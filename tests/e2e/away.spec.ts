import { expect, test } from '@playwright/test'

const day = (offset: number) => {
  const date = new Date(Date.UTC(2026, 11, 22 + offset, 12))
  return { key: date.toISOString().slice(0, 10), label: new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date) }
}

// Chores due within three hours are not handed over, so the tests start in the morning.
test.use({ timezoneId: 'America/Toronto' })
test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-22T10:00:00-05:00') })
})

for (const design of ['classic', 'slate'] as const) {
  test(`going away hands your chores over until you are back (${design})`, async ({ page }) => {
    if (design === 'slate') await page.addInitScript(() => localStorage.setItem('howsehowld:design', 'slate'))
    await page.goto('/chores')
    const kitchen = page.locator('.occurrence-card').filter({ hasText: 'Stove & counters' })

    await page.getByRole('button', { name: 'Going away' }).click()
    const dialog = page.getByRole('dialog', { name: 'Going away' })
    const save = dialog.getByRole('button', { name: 'Go away' })
    await expect(dialog.getByLabel('Leaving')).toHaveValue(day(0).key)
    // There is no going away without a return date after the day you leave.
    await expect(save).toBeDisabled()
    await expect(dialog.getByText('Choose the day you’re back.')).toBeVisible()
    await dialog.getByLabel('Back on').fill(day(0).key)
    await expect(save).toBeDisabled()
    await expect(dialog.getByText('The day you’re back has to be after the day you leave.')).toBeVisible()
    await dialog.getByLabel('Back on').fill(day(13).key)
    await expect(dialog.getByText('1 of your chores will be covered.')).toBeVisible()
    await save.click()
    await expect(dialog).toBeHidden()

    const notice = page.getByRole('region', { name: 'Who is away' })
    await expect(notice.getByText('You’re away', { exact: true })).toBeVisible()
    await expect(notice).toContainText(`Back ${day(13).label} · Maya is covering for you`)
    await expect(page.getByText(`Dates saved. You’re back ${day(13).label}.`)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Going away' })).toHaveCount(0)
    await expect(kitchen).toContainText('Maya')
    await expect(kitchen).toContainText('Covering for you')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

    // The overview says so too.
    await page.getByRole('link', { name: /Overview/ }).last().click()
    await expect(page.getByRole('main').getByText(design === 'slate' ? `Away until ${day(13).label}` : 'You’re away')).toBeVisible()
    await page.getByRole('link', { name: /Chores/ }).last().click()

    await notice.getByRole('button', { name: 'I’m back' }).click()
    await expect(notice).toHaveCount(0)
    await expect(page.getByText('Covering for you')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Going away' })).toBeVisible()
  })
}

test('a chore too close to hand over is still yours, and says so', async ({ page }) => {
  await page.clock.setSystemTime(new Date('2026-12-22T21:30:00-05:00'))
  await page.goto('/chores')
  await page.getByRole('button', { name: 'Going away' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Back on').fill(day(13).key)
  await expect(dialog.getByText('Too late to hand over, so still yours: Stove & counters.')).toBeVisible()
  await expect(dialog.getByText('will be covered')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Go away' }).click()
  const notice = page.getByRole('region', { name: 'Who is away' })
  await expect(notice).toContainText('Still yours to do: Stove & counters')
  await expect(notice).not.toContainText('covering')
})

test('a trip can be planned, moved and called off', async ({ page }) => {
  await page.goto('/chores')
  await page.getByRole('button', { name: 'Going away' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Leaving').fill(day(4).key)
  await dialog.getByLabel('Back on').fill(day(13).key)
  await expect(dialog.getByText('None of your scheduled chores fall on those days.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Go away' }).click()

  const notice = page.getByRole('region', { name: 'Who is away' })
  await expect(notice.getByText(`You’re away from ${day(4).label}`)).toBeVisible()
  await notice.getByRole('button', { name: 'Change dates' }).click()
  await expect(dialog.getByLabel('Leaving')).toHaveValue(day(4).key)
  await dialog.getByLabel('Back on').fill(day(6).key)
  await dialog.getByRole('button', { name: 'Save dates' }).click()
  await expect(notice).toContainText(`Back ${day(6).label}`)
  await notice.getByRole('button', { name: 'Not going' }).click()
  await expect(notice).toHaveCount(0)
})

test('being away ends by itself on the return date', async ({ page }) => {
  await page.goto('/chores')
  await page.getByRole('button', { name: 'Going away' }).click()
  await page.getByRole('dialog').getByLabel('Back on').fill(day(1).key)
  await page.getByRole('dialog').getByRole('button', { name: 'Go away' }).click()
  const notice = page.getByRole('region', { name: 'Who is away' })
  await expect(notice).toBeVisible()
  await page.clock.fastForward('14:30:00')
  await expect(notice).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Going away' })).toBeVisible()
})
