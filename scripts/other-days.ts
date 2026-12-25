import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig } from 'vitest/config';
import usual from '../vitest.config.ts';

const clock = fileURLToPath(new URL('clock.js', import.meta.url));
const day = (name: string, time: string, TZ: string) => ({
  test: { name, env: { TZ, AHEAD: String(Date.parse(time) - Date.now()), NODE_OPTIONS: `--import=${clock}`, FC_RUNS: '20' } },
});

/** The unit tests as if it were another day. A test can pass on the day when it was written, and on no other. */
export default mergeConfig(usual, defineConfig({
  test: {
    // This is about dates, not about speed.
    testTimeout: 30_000,
    projects: [
      day('leap day', '2028-02-29T17:00Z', 'America/New_York'),
      // In UTC it is still the year before.
      day('new year', '2030-12-31T11:20Z', 'Pacific/Auckland'),
      // The night in which the clocks go back, on a day of 25 hours.
      day('end of summer time', '2027-10-30T23:30Z', 'Europe/Amsterdam'),
    ],
  },
}));
