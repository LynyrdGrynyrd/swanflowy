import { defineConfig } from '@playwright/test';

// The tests work out dates too, and have to be on the same day as the browser.
const zone = 'Europe/Amsterdam';
process.env.TZ = zone;

export default defineConfig({
  testDir: '.',
  outputDir: '../test-results',
  fullyParallel: true,
  workers: 4,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: [['list']],
  use: {
    viewport: { width: 1200, height: 800 }, locale: 'en-US', timezoneId: zone, trace: 'off',
    // A microphone that hears beeps.
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  },
});
