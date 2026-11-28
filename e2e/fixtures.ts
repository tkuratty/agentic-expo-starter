// Shared fixture: a test fails if the page throws an error it does not catch (pageerror).
import { expect, test as base } from '@playwright/test';

export const test = base.extend<{ failOnPageError: undefined }>({
  failOnPageError: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => {
        errors.push(`${page.url()}: ${error.stack ?? error.message}`);
      });
      await use(undefined);
      expect(errors, 'the page threw an error (pageerror)').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
