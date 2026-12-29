import { expect, test } from '@playwright/test'

test.use({ timezoneId: 'America/Toronto' })
test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-22T10:00:00-05:00') })
})

test('a removed roommate’s chores go to someone else', async ({ page }) => {
  await page.goto('/chores')
  const garbage = page.locator('.occurrence-card').filter({ hasText: 'Garbage to the curb' })
  await expect(garbage).toContainText('Noah')

  await page.getByRole('link', { name: 'Settings' }).first().click()
  await page.getByRole('button', { name: 'Actions for Noah' }).click()
  await page.getByRole('menuitem', { name: 'Remove from the house' }).click()
  const dialog = page.getByRole('dialog', { name: 'Remove Noah from the house?' })
  await expect(dialog).toContainText('their chores go to everyone else')
  await dialog.getByRole('button', { name: 'Remove access' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Roommate removed from the household.')).toBeVisible()

  await page.getByRole('link', { name: /Chores/ }).last().click()
  // It is yours now, on the Your turn card.
  await expect(page.getByRole('heading', { name: 'Garbage to the curb' })).toBeVisible()
  await expect(page.locator('.occurrence-card').filter({ hasText: /Noah|Former roommate/ })).toHaveCount(0)

  // What they paid and owned stays, under a name that says they left.
  await page.getByRole('link', { name: /Money/ }).last().click()
  await expect(page.getByText('Payment from Former roommate')).toBeVisible()
  await page.getByRole('button', { name: 'View balance for Former roommate' }).click()
  await expect(page.getByRole('dialog', { name: 'Former roommate\'s balance' })).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await page.getByRole('link', { name: /Driveway/ }).last().click()
  await expect(page.getByRole('heading', { name: 'Driveway' }).first()).toBeVisible()
  await page.getByRole('link', { name: /Calendar/ }).last().click()
  await expect(page.getByRole('heading', { name: /Calendar/ }).first()).toBeVisible()
})
