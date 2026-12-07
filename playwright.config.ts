import { defineConfig, devices } from '@playwright/test'

process.env.VITE_DEMO_MODE = 'true'

const baseURL = 'http://127.0.0.1:5175'

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  webServer: {
    command: 'pnpm dev --host 127.0.0.1 --port 5175',
    url: 'http://127.0.0.1:5175',
    reuseExistingServer: false,
  },
  use: {
    baseURL,
    trace: 'on-first-retry',
    // The new design is the default. Most of these suites were written against the classic
    // pages, so every test starts on a device that chose classic. slate-design.spec.ts clears this.
    storageState: {
      cookies: [],
      origins: [{ origin: baseURL, localStorage: [{ name: 'howsehowld:design', value: 'classic' }] }],
    },
  },
  projects: [
    { name: 'mobile-chrome', use: { ...devices['Pixel 7'] } },
    { name: 'mobile-safari', use: { ...devices['iPhone 14'] } },
  ],
})
