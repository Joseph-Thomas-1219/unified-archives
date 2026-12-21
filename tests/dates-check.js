// tests/dates-check.js — checks that dates.js reads catalog dates correctly.
//
// Usage:  node tests/dates-check.js
// Needs no internet and no running site. Prints one line per date and a
// total; it exits with an error code if any check fails.

const { yearRange, fitsRange, naraDate, europeanaDate } = require("../dates");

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
  ["1800s", { from: 1850, to: 1860 }, null], // a whole century is too vague (over 30 years)
  ["1960s", { from: 1965, to: 1975 }, true], // a decade overlapping the range still passes
  ["1914-1918", { from: 1910, to: 1920 }, true],
  ["1900-1930", { from: 1914, to: 1918 }, true], // exactly 30 years: still precise enough
  ["1900-1931", { from: 1914, to: 1918 }, null], // 31 years: too long
  ["1636-05-06–1949-03-28", { from: 1914, to: 1918 }, null], // NARA folder spanning 300 years
  ["1851–1953", { from: 1914, to: 1918 }, null], // LOC folder
  ["1848–1957", { from: 1910, to: 1920 }, null], // Blackwell Family Papers
  ["19XX", { from: 1910, to: 1920 }, null],
  ["Second millenium AD, years 1001-2000", { from: 1910, to: 1920 }, null],
  ["1001-2000", { from: 1910, to: 1920 }, null],
  ["1925", { from: 1910, to: 1920 }, false], // a precise date outside the range is still "no"
  ["191X", { from: 1920, to: null }, false],
  ["Unknown", { from: 1900, to: 1950 }, null],
];
for (const [input, range, expected] of RANGE_CHECKS) {
  const got = fitsRange(input, range);
  const ok = got === expected;
  if (!ok) failures += 1;
  console.log(`${ok ? "pass" : "FAIL"}  fitsRange(${JSON.stringify(input)}, ${range.from}-${range.to}) -> ${got}${ok ? "" : `  (expected ${expected})`}`);
}

// Which date a record gets (naraDate and europeanaDate). Hand-written
// records shaped like the archives' answers; nothing is fetched or saved.
const year = (y) => ({ year: y, logicalDate: `${y}-01-01` });
const TITLE = (t) => [{ identifier: "M336", title: t }];
const PICK_CHECKS = [
  ["NARA: own production date is used", naraDate({ productionDates: [{ year: 1918, month: 4, day: 6, logicalDate: "1918-04-06" }] }).date, "1918-04-06"],
  ["NARA: coverage dates are used", naraDate({ coverageStartDate: year(1914), coverageEndDate: year(1918) }).date, "1914–1918"],
  ["NARA: a short series' dates stand in for a folder with no date",
    naraDate({ ancestors: [{ distance: 1, levelOfDescription: "series", inclusiveStartDate: year(1957), inclusiveEndDate: year(1978) }] }).date, "1957–1978"],
  ["NARA: a series over 30 years gives no date",
    naraDate({ ancestors: [{ distance: 1, inclusiveStartDate: year(1910), inclusiveEndDate: year(1963) }] }).date, null],
  ["NARA: microfilm folder takes the publication's content years, not the 1961 filming year",
    naraDate({ microformPublications: TITLE("M336 - Records of the Department of State Relating to Internal Affairs of Germany, 1910-1929."),
      ancestors: [{ distance: 1, inclusiveStartDate: year(1961), inclusiveEndDate: year(1961) }] }).date, "1910–1929"],
  ["NARA: microfilm folder with no years in the publication title is undated (not 1961)",
    naraDate({ microformPublications: TITLE("M1234 - Some Records"), ancestors: [{ distance: 1, inclusiveStartDate: year(1961), inclusiveEndDate: year(1961) }] }).date, null],
  ["NARA: microfilm publication spanning over 30 years is undated",
    naraDate({ microformPublications: TITLE("M5 - Records, 1789-1945.") }).date, null],
  ["Europeana: content date is chosen, not the 2014 day it was added",
    europeanaDate({ dataProvider: ["Europeana 1914-1918"], edmTimespanLabel: [{ def: "2014-02-24" }, { def: "1918-09-16" }, { def: "21. Jahrhundert" }, { def: "1900-luku" }] }), "1918-09-16"],
  ["Europeana: content dates are joined into one span",
    europeanaDate({ dataProvider: ["Europeana 1914-1918"], edmTimespanLabel: [{ def: "1918-09-27" }, { def: "2013-11-08" }, { def: "1914-08-02" }] }), "1914-08-02–1918-09-27"],
  ["Europeana: only the added-on date means no date",
    europeanaDate({ dataProvider: ["Europeana 1914-1918"], edmTimespanLabel: [{ def: "2013-11-11" }, { def: "20. Jahrhundert" }, { def: "1900-luku" }] }), null],
  ["Europeana: a 2010 photo from another collection keeps its date",
    europeanaDate({ dataProvider: ["Some Museum"], edmTimespanLabel: [{ def: "2010-05-01" }] }), "2010-05-01"],
  ["Europeana: year list becomes a span", europeanaDate({ year: ["1914", "1918"] }), "1914–1918"],
  ["Europeana: placeholder year 0 is ignored", europeanaDate({ year: ["0"], edmTimespanLabel: [{ def: "1911-08-06/1911-08-06" }] }), "1911-08-06"],
  ["Europeana: a span label is kept", europeanaDate({ edmTimespanLabel: [{ def: "1913-02-09/1913-02-19" }] }), "1913-02-09–1913-02-19"],
];
for (const [name, got, expected] of PICK_CHECKS) {
  const ok = got === expected;
  if (!ok) failures += 1;
  console.log(`${ok ? "pass" : "FAIL"}  ${name} -> ${JSON.stringify(got)}${ok ? "" : `  (expected ${JSON.stringify(expected)})`}`);
}

const total = CHECKS.length + RANGE_CHECKS.length + PICK_CHECKS.length;
console.log(`\n${total - failures} of ${total} checks passed.`);
if (failures) process.exit(1);
