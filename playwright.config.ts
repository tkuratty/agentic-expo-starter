// End-to-end tests of the screens (npm run test:e2e). They open the web export of the app in
// Chromium. Native-only features (camera, sensors, ...) are not available on the web.
//
// Export: every run exports the app again (webServer), so a stale export cannot pass the tests.
// Port: fixed (8790 by default, E2E_PORT to change). reuseExistingServer is false, so if another
//   process holds the port the run stops instead of testing a different server.
// Output: screenshots and traces of failed tests in test-results/, the HTML report in
//   playwright-report/ (both in .gitignore; CI uploads them as artifacts on failure).
import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env['E2E_PORT'] ?? '8790');
const siteDir = 'e2e-site';

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  forbidOnly: Boolean(process.env['CI']),
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: `http://127.0.0.1:${String(port)}`,
    screenshot: 'only-on-failure',
    // Traces cost CPU, so keep them for failed tests only
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      // About the size of an iPhone
      use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 } },
    },
  ],
  webServer: {
    command: `node scripts/web-site.mjs export ${siteDir} && node scripts/web-site.mjs serve ${siteDir} ${String(port)}`,
    url: `http://127.0.0.1:${String(port)}/`,
    reuseExistingServer: false,
    // Includes the time to export
    timeout: 300_000,
  },
});
