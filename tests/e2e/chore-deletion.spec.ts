import { expect, test } from '@playwright/test'

test('deleting a routine requires confirmation and removes its card', async ({ page }) => {
  await page.goto('/chores')
  const rows = page.locator('.routine-row')
  await expect(rows.first()).toBeVisible()
  const count = await rows.count()
  const askToDelete = async () => {
    await rows.first().getByRole('button', { name: /^Actions for / }).click()
    await page.getByRole('menuitem', { name: 'Delete' }).click()
  }
  const dialog = page.getByRole('dialog', { name: /^Delete .+\?$/ })
  await askToDelete()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  await expect(rows).toHaveCount(count)
  await askToDelete()
  await dialog.getByRole('button', { name: 'Delete chore' }).click()
  await expect(rows).toHaveCount(count - 1)
})
