import { defineConfig } from '@playwright/test';
import usual from './playwright.config.ts';

// Tests that are left out, by the start of their name.
const needsChromium = [
  // Only there a test can stop a tab in the middle of its work,
  /over plain http, a tab that (stands still|is behind the Back button)/,
  // type as the keyboard of a phone does,
  /phone keyboards that build words letter by letter/,
  /phone tools wait for a word that the keyboard is still composing/,
  // and take the storage away from under a page.
  /typing goes on when the browser drops the storage/,
  /nobody is bothered when it does so once more/,
];
// Playwright can't make a phone of Firefox (isMobile), and the phones here have no WebKit.
const needsPhone = [
  /a narrow phone can review a tag offline/,
  /a narrow phone replaces text offline/,
  /a narrow phone sorts offline/,
  /a phone can review a long template/,
  /a phone: touch, toolbar, long texts fit/,
  /a phone can write about an appointment|phone tools insert|a phone can open Go to|a tap in phone search/,
  /a phone can reorder by tapping/,
  /on a phone the date dialog fits/,
  /Today says at once that reminders are off/,
  /the phone (hands over its reminders|says when it may know less)/,
  /on a phone: a to-do in one tap/,
  /on a phone: the buttons go from cell to cell/,
];
// Without a window, only text and web pages get on the clipboard of Firefox.
const needsWindow = [/cutting and pasting a bullet moves its attachments/, /a bullet that is cut and pasted is still the same one/, /what is cut and pasted over some of its own words/, /a table of one column that is copied here/];
const notInWebKit = [
  // Playwright's WebKit can't load a page again without a network.
  /text size survives an offline restart/,
  /a full disk during a rename/,
  /a narrow template preview works offline/,
  /works offline, starts offline/,
  /a device can recover an unsent note offline by default/,
  /nothing is missing on the device after writing to it failed/,
  /signing out empties the device/,
  // After Escape, Tab begins at the top of the page there.
  /Tab goes into the outline/,
];

/**
 * What browsers do differently, in the engine of Safari and in Firefox: typing and the caret, what is kept on the device,
 * and working without a connection. Not a part of `npm run e2e`, which stays as quick as it was.
 */
export default defineConfig(usual, {
  testMatch: /(writing|writing-marks|getting-around|focus-entry|backlinks|journal-navigation|notes-home|menu-order|moment-capture|moment-days|moment-people|box-suggestions|phone-tools|syncing|restore|safety|firstday|drafts|small-forms|restart|spoken|tables|grids|rename-tag|find-replace|sort-list|template|text-size|reference|google|google-client)\.spec\.ts/,
  // The microphone of the usual ones is a flag that only Chromium knows.
  use: { launchOptions: {} },
  projects: [
    // All restart tests require offline navigation, unavailable in Playwright's WebKit.
    { name: 'webkit', use: { browserName: 'webkit' }, testIgnore: /restart\.spec\.ts/, grepInvert: [...needsChromium, ...needsPhone, ...notInWebKit] },
    // `Cross-Origin-Opener-Policy` puts a page into another process while it loads. Playwright's Firefox then misses now and then that it arrived.
    { name: 'firefox', use: { browserName: 'firefox', launchOptions: { firefoxUserPrefs: { 'browser.tabs.remote.useCrossOriginOpenerPolicy': false } } }, grepInvert: [...needsChromium, ...needsPhone, ...needsWindow] },
  ],
});
