// Loaded before anything else by the tests on other days: here the clock is AHEAD by so many milliseconds.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const Real = Date;
const ahead = Number(process.env.AHEAD);
globalThis.Date = class extends Real {
  constructor(...args) {
    if (args.length) super(...args);
    else super(Real.now() + ahead);
  }
  static now() {
    return Real.now() + ahead;
  }
};

// The disk writes down the real time. It is told and asked as if it had this clock too.
const { statSync, utimesSync } = fs;
fs.statSync = (...args) => {
  const found = statSync(...args);
  if (found) found.mtimeMs += ahead;
  return found;
};
fs.utimesSync = (path, ...times) => utimesSync(path, ...times.map((time) => new Real((time instanceof Real ? Number(time) : time * 1000) - ahead)));
syncBuiltinESMExports();
