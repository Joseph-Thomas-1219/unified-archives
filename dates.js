// dates.js — reading years out of messy archive dates.
// Used by server.js (date filters) and relevance.js (the period signal).

// Archives write dates every which way. This pulls out the years and returns
// the earliest and latest:
//   "1969/06/16"     -> 1969 to 1969
//   "ca. 1906-1920"  -> 1906 to 1920
//   "1848–1957"      -> 1848 to 1957
//   "1914-18"        -> 1914 to 1918 (the second year shortened)
//   "1960s"          -> 1960 to 1969
//   "1800s"          -> 1800 to 1899 (the whole century)
//   "19th century", "siglo XIX", "18--", "19XX" -> 1800 to 1899 / 1900 to 1999
//   "186-?", "191X"  -> 1860 to 1869 / 1910 to 1919
//   "Unknown", "nd"  -> null (no readable year)
function yearRange(dateText) {
  if (typeof dateText !== "string") return null;
  const years = [...plainYears(dateText), ...shortRangeYears(dateText), ...unclearYears(dateText)];
  if (years.length === 0) return null;
  return { start: Math.min(...years), end: Math.max(...years) };
}

// Four-digit years, plus decades and centuries written with an "s".
function plainYears(text) {
  const years = [];
  for (const match of text.matchAll(/(?<!\d)(1\d{3}|20\d{2})(s)?(?!\d)/g)) {
    const year = Number(match[1]);
    years.push(year);
    if (!match[2]) continue;
    // "1800s" means the 1800s century. ("2000s" is left as the decade,
    // since the 21st century isn't over.)
    if (year % 100 === 0 && year < 2000) years.push(year + 99);
    else if (year % 10 === 0) years.push(year + 9); // a decade like "1960s"
  }
  return years;
}

// Ranges whose second year is shortened to two digits: "1914-18", "1861–65",
// "1939/45". The shortened year takes the first year's century, and must come
// after it. Two digits from 01 to 12 after a plain hyphen or slash usually
// mean a month instead ("1914-05" is May 1914, as several archives write it),
// so those are left alone. An en or em dash ("1910–12") is only used for
// ranges, so it always counts. Full dates like "1913-02-09" are skipped.
function shortRangeYears(text) {
  const years = [];
  for (const match of text.matchAll(/(?<!\d)(1\d{3}|20\d{2})\s?([-–—/])\s?(\d{2})(?!\d)(?!\s?[-/]\d)/g)) {
    const start = Number(match[1]);
    const twoDigits = Number(match[3]);
    const end = Math.floor(start / 100) * 100 + twoDigits;
    const couldBeMonth = twoDigits >= 1 && twoDigits <= 12 && (match[2] === "-" || match[2] === "/");
    if (end > start && !couldBeMonth) years.push(end);
  }
  return years;
}

// Catalogers mark an unknown digit with "-", "?", "X" or "u", and write
// centuries in words. Each rule below finds one of these and gives back the
// first and last year it could mean.
const UNCLEAR_DATE_RULES = [
  // "18--", "[18--?]", "19XX", "19uu": some year in that century
  { pattern: /(?<!\d)(1\d|20)(--|[xXu]{2})(?![\dA-Za-z])/g, span: (m) => century(Number(m[1]) + 1) },
  // "186-", "186-?", "186?", "191X", "191u": some year in that decade
  { pattern: /(?<!\d)(1\d{2}|20\d)(-|\?|[xXu])(?![\dA-Za-z-])/g, span: (m) => decade(Number(m[1])) },
  // "19th century", "19th-century", "early 20th century"
  { pattern: /(?<!\d)(\d{2})(?:st|nd|rd|th)[\s-]+century/gi, span: (m) => century(Number(m[1])) },
  // Spanish "siglo XIX"
  { pattern: /\bsiglo\s+([IVXL]+)\b/gi, span: (m) => century(romanToNumber(m[1])) },
];

function unclearYears(text) {
  const years = [];
  for (const rule of UNCLEAR_DATE_RULES) {
    for (const match of text.matchAll(rule.pattern)) {
      const span = rule.span(match);
      if (span) years.push(span.start, span.end);
    }
  }
  return years;
}

// The 19th century is 1800-1899 (approximate: strictly it's 1801-1900, but
// catalogs use it the everyday way). Only centuries the year reader above
// also understands (the 11th to the 21st) count.
function century(number) {
  if (!(number >= 11 && number <= 21)) return null;
  const start = (number - 1) * 100;
  return { start, end: start + 99 };
}

// "186" -> 1860 to 1869
function decade(firstThreeDigits) {
  const start = firstThreeDigits * 10;
  return { start, end: start + 9 };
}

// "XIX" -> 19. Only needs the letters used for centuries.
function romanToNumber(roman) {
  const values = { I: 1, V: 5, X: 10, L: 50 };
  const letters = roman.toUpperCase().split("").map((letter) => values[letter]);
  // A smaller letter before a bigger one is subtracted (the I in "XIV").
  return letters.reduce((total, value, i) => total + (value < (letters[i + 1] || 0) ? -value : value), 0);
}

// Does an item's date overlap the chosen range? true, false, or null if the
// date has no readable year. Overlap means a collection dated 1900-1980 counts
// for 1965-1975, since it may hold material from those years.
function fitsRange(dateText, range) {
  const years = yearRange(dateText);
  if (!years) return null;
  return (range.from == null || years.end >= range.from) && (range.to == null || years.start <= range.to);
}

module.exports = { yearRange, fitsRange };
