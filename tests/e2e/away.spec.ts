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
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('button', { name: 'Going away' })).toBeFocused()
    await page.getByRole('button', { name: 'Going away' }).click()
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
    await expect(notice).toBeFocused()
    await expect(notice).toContainText(`Back ${day(13).label} · Maya is covering for you`)
    await expect(page.getByText(`Dates saved. You’re back ${day(13).label}.`)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Going away' })).toHaveCount(0)
    await expect(kitchen).toContainText('Maya')
    await expect(kitchen).toContainText('Covering for you')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

    // The overview says so too.
    await page.getByRole('link', { name: /Overview/ }).last().click()
    await expect(page.getByRole('main').getByText(design === 'slate' ? `Away until ${day(13).label}` : 'You’re away')).toBeVisible()
    if (design === 'classic') await expect(page.getByText('Covering for you · Kitchen')).toBeVisible()
    await page.getByRole('link', { name: /Chores/ }).last().click()

    await notice.getByRole('button', { name: 'I’m back' }).click()
    await expect(notice).toHaveCount(0)
    await expect(page.getByText('Covering for you')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Going away' })).toBeFocused()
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
  await dialog.getByLabel('Back on').fill(day(13).key)
  await dialog.getByLabel('Leaving').fill(day(-1).key)
  await expect(dialog.getByLabel('Leaving')).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.getByLabel('Back on')).toHaveAttribute('aria-invalid', 'false')
  await dialog.getByLabel('Leaving').fill(day(4).key)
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

test('the new design’s overview lists a planned trip', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('howsehowld:design', 'slate'))
  await page.goto('/chores')
  await page.getByRole('button', { name: 'Going away' }).click()
  await page.getByRole('dialog').getByLabel('Leaving').fill(day(4).key)
  await page.getByRole('dialog').getByLabel('Back on').fill(day(13).key)
  await page.getByRole('dialog').getByRole('button', { name: 'Go away' }).click()
  await page.getByRole('link', { name: /Overview/ }).last().click()
  await expect(page.getByRole('main').getByText(`Away from ${day(4).label}`)).toBeVisible()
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

test('changing the dates while away keeps the day you left', async ({ page }) => {
  await page.goto('/chores')
  await page.getByRole('button', { name: 'Going away' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Back on').fill(day(13).key)
  await dialog.getByRole('button', { name: 'Go away' }).click()
  await page.clock.fastForward('48:00:00')
  await page.getByRole('button', { name: 'Change dates' }).click()
  await expect(dialog.getByLabel('Leaving')).toHaveValue(day(0).key)
  await dialog.getByLabel('Back on').fill(day(2).key)
  await expect(dialog.getByText('Choose a day after today. If you’re home already, use “I’m back”.')).toBeVisible()
  await dialog.getByLabel('Back on').fill(day(20).key)
  await dialog.getByRole('button', { name: 'Save dates' }).click()
  await expect(page.getByRole('region', { name: 'Who is away' })).toContainText(`Back ${day(20).label}`)
})

test('a trip past the scheduled month says later chores are covered too', async ({ page }) => {
  await page.goto('/chores')
  await page.getByRole('button', { name: 'Going away' }).click()
  const dialog = page.getByRole('dialog')
  const later = dialog.getByText(`Chores after ${day(30).label} aren’t scheduled yet. They’re covered as they come up.`)
  await dialog.getByLabel('Back on').fill(day(31).key)
  await expect(dialog.getByText('1 of your chores will be covered.')).toBeVisible()
  await expect(later).toHaveCount(0)
  await dialog.getByLabel('Back on').fill(day(60).key)
  await expect(later).toBeVisible()
  await dialog.getByLabel('Leaving').fill(day(40).key)
  await expect(later).toBeVisible()
  await expect(dialog.getByText('None of your scheduled chores')).toHaveCount(0)
})

test('a chore is assigned by hand to someone who is home', async ({ page }) => {
  await page.goto('/chores')
  await page.getByRole('button', { name: 'New chore' }).click()
  const form = page.getByRole('dialog', { name: 'Create a chore' })
  await form.getByLabel('Chore name').fill('Wash the windows')
  await form.getByLabel('Area').fill('House')
  await form.getByLabel('Assignment').selectOption('manual')
  await form.getByRole('button', { name: 'Create chore' }).click()
  await expect(form).toBeHidden()
  await page.getByRole('button', { name: 'Going away' }).click()
  await page.getByRole('dialog').getByLabel('Back on').fill(day(13).key)
  await page.getByRole('dialog').getByRole('button', { name: 'Go away' }).click()

  await page.getByRole('button', { name: 'Assign', exact: true }).click()
  const assign = page.getByRole('dialog', { name: 'Assign this chore' })
  const roommate = assign.getByLabel('Roommate')
  await expect(roommate.locator('option:checked')).toHaveText('Maya')
  await expect(assign.getByRole('button', { name: 'Assign chore' })).toBeEnabled()
  // Someone picked for a day they are home may be away on another.
  await assign.getByLabel('Due date').fill(day(13).key)
  await roommate.selectOption({ label: 'Brandon' })
  await assign.getByLabel('Due date').fill(day(5).key)
  await expect(assign.getByText('Brandon is away that day. Choose someone who is home.')).toBeVisible()
  await expect(assign.getByRole('button', { name: 'Assign chore' })).toBeDisabled()
})
