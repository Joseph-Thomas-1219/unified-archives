// tests/dates-check.js — checks that dates.js reads catalog dates correctly.
//
// Usage:  node tests/dates-check.js
// Needs no internet and no running site. Prints one line per date and a
// total; it exits with an error code if any check fails.

const { yearRange, fitsRange } = require("../dates");

// Each row: the date as an archive writes it, and the years we expect
// (null = no readable year).
const CHECKS = [
  // Plain years, full dates and ranges (these must keep working as before)
  ["1908", [1908, 1908]],
  ["1969-11-11", [1969, 1969]],
  ["1969-11-11T00:00:00Z", [1969, 1969]],
  ["1969/06/16", [1969, 1969]],
  ["1848–1957", [1848, 1957]],
  ["1910-1920", [1910, 1920]],
  ["[1910..1920]", [1910, 1920]],
  ["ca. 1906-1920", [1906, 1920]],
  ["1913-02-09–1913-02-19", [1913, 1913]],
  // Ranges with the second year shortened to two digits
  ["1914-18", [1914, 1918]],
  ["1861–65", [1861, 1865]],
  ["ca. 1898-99", [1898, 1899]],
  ["1939/45", [1939, 1945]],
  ["1910–12", [1910, 1912]],
  // ... but a year and month stay one year
  ["1914-05", [1914, 1914]],
  ["1899-12", [1899, 1899]],
  ["1972-10-01–1975-04-30", [1972, 1975]],
  ["c. 1915", [1915, 1915]],
  ["1910?", [1910, 1910]],
  ["[c1902]", [1902, 1902]],
  // Decades and centuries written with an "s"
  ["1960s", [1960, 1969]],
  ["1910s", [1910, 1919]],
  ["1800s", [1800, 1899]],
  ["mid-1900s", [1900, 1999]],
  ["2000s", [2000, 2009]],
  // Centuries in words
  ["19th century", [1800, 1899]],
  ["19th-century", [1800, 1899]],
  ["early 20th century", [1900, 1999]],
  ["Late 18th Century", [1700, 1799]],
  ["21st century", [2000, 2099]],
  ["siglo XIX", [1800, 1899]],
  ["Siglo XX", [1900, 1999]],
  // Unknown digits
  ["18--", [1800, 1899]],
  ["[18--?]", [1800, 1899]],
  ["186-", [1860, 1869]],
  ["186-?", [1860, 1869]],
  ["[186-?]", [1860, 1869]],
  ["186?", [1860, 1869]],
  ["191X", [1910, 1919]],
  ["191x", [1910, 1919]],
  ["19XX", [1900, 1999]],
  ["19uu", [1900, 1999]],
  ["192u", [1920, 1929]],
  // Mixed
  ["between 1850 and 186-", [1850, 1869]],
  // No year at all
  ["Unknown", null],
  ["nd", null],
  ["", null],
  [null, null],
  ["5th century", null], // too early for the year reader; left as unknown
];

let failures = 0;
for (const [input, expected] of CHECKS) {
  const got = yearRange(input);
  const gotPair = got ? [got.start, got.end] : null;
  const ok = JSON.stringify(gotPair) === JSON.stringify(expected);
  if (!ok) failures += 1;
  console.log(`${ok ? "pass" : "FAIL"}  ${JSON.stringify(input).padEnd(26)} -> ${JSON.stringify(gotPair)}${ok ? "" : `  (expected ${JSON.stringify(expected)})`}`);
}

// fitsRange uses yearRange, so a couple of checks that the filter agrees.
const RANGE_CHECKS = [
  ["1800s", { from: 1850, to: 1860 }, true],
  ["191X", { from: 1920, to: null }, false],
  ["Unknown", { from: 1900, to: 1950 }, null],
];
for (const [input, range, expected] of RANGE_CHECKS) {
  const got = fitsRange(input, range);
  const ok = got === expected;
  if (!ok) failures += 1;
  console.log(`${ok ? "pass" : "FAIL"}  fitsRange(${JSON.stringify(input)}, ${range.from}-${range.to}) -> ${got}${ok ? "" : `  (expected ${expected})`}`);
}

const total = CHECKS.length + RANGE_CHECKS.length;
console.log(`\n${total - failures} of ${total} checks passed.`);
if (failures) process.exit(1);
