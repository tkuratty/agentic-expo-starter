import { expect, test } from './fixtures';

test('the counter adds one until it is full', async ({ page }) => {
  await page.goto('/');
  const count = page.getByRole('heading');
  const button = page.getByRole('button', { name: 'Add one' });
  await expect(count).toHaveText('0');
  for (let i = 0; i < 5; i++) await button.click();
  await expect(count).toHaveText('5 (full)');
  await expect(button).toBeDisabled();
});
