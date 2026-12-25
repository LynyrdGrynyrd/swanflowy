import { defineConfig } from '@playwright/test';
import usual from './playwright.config.ts';

// Tests that are left out, by the start of their name.
const needsChromium = [
  // Only there a test can stop a tab in the middle of its work,
  /over plain http, a tab that (stands still|is behind the Back button)/,
  // type as the keyboard of a phone does,
  /phone keyboards that build words letter by letter/,
  // and take the storage away from under a page.
  /typing goes on when the browser drops the storage/,
  /nobody is bothered when it does so once more/,
];
// Playwright can't make a phone of Firefox (isMobile).
const needsPhone = [
  /a phone: touch, toolbar, long texts fit/,
  /on a phone the date dialog fits/,
  /Today says at once that reminders are off/,
  /on a phone: a to-do in one tap/,
];

/**
 * What browsers do differently, in the engine of Safari and in Firefox: typing and the caret, what is kept on the device,
 * and working without a connection. Not a part of `npm run e2e`, which stays as quick as it was.
 */
export default defineConfig(usual, {
  testMatch: /(writing|syncing|safety|firstday)\.spec\.ts/,
  // The microphone of the usual ones is a flag that only Chromium knows.
  use: { launchOptions: {} },
  projects: [
    { name: 'webkit', use: { browserName: 'webkit' }, grepInvert: needsChromium },
    { name: 'firefox', use: { browserName: 'firefox' }, grepInvert: [...needsChromium, ...needsPhone] },
  ],
});
