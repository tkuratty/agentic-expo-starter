import { expect, test } from './fixtures';

test('the counter adds one until it is full', async ({ page }) => {
  await page.goto('/');
  // The header's title (the app's name) is a heading too; the count is the one that starts with a digit
  const count = page.getByRole('heading', { name: /^\d/ });
  const button = page.getByRole('button', { name: 'Add one' });
  await expect(count).toHaveText('0');
  for (let i = 0; i < 5; i++) await button.click();
  await expect(count).toHaveText('5 (full)');
  await expect(button).toBeDisabled();
});
