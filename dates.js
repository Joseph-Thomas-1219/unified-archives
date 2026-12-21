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

// A date spanning more than this many years is too vague for the From-To
// filter: "1851-1953", "19XX", "1800s" or "1001-2000" would pass almost any
// range just by overlapping it. Such records are treated like undated ones
// (left out unless the visitor ticks "include undated"). Short spans
// ("1914-1918", "1960s") still count by overlap.
const MAX_RANGE_SPAN_YEARS = 30;

// Does an item's date overlap the chosen range? true, false, or null if the
// date has no readable year OR is too long a span to be precise (see
// MAX_RANGE_SPAN_YEARS). Overlap means a collection dated 1960-1980 counts
// for 1965-1975, since it may hold material from those years.
function fitsRange(dateText, range) {
  const years = yearRange(dateText);
  if (!years) return null;
  if (years.end - years.start > MAX_RANGE_SPAN_YEARS) return null;
  return (range.from == null || years.end >= range.from) && (range.to == null || years.start <= range.to);
}

// ---------- Choosing the date of a record ----------
// Each archive keeps several dates per record. These pick the one that says
// when the material was made or what years it covers.

// One NARA date ({ year, month, day }, any part may be missing) as text:
// "1914-05-06", "1914-05" or "1914".
function naraDatePart(d) {
  if (!d || !d.year) return null;
  const two = (n) => String(n).padStart(2, "0");
  if (!d.month) return String(d.year);
  return d.day ? `${d.year}-${two(d.month)}-${two(d.day)}` : `${d.year}-${two(d.month)}`;
}

function naraSpan(start, end) {
  const a = naraDatePart(start);
  const b = naraDatePart(end);
  if (!a || !b || a === b) return a || b;
  return `${a}–${b}`;
}

// How many years a series may span for its dates to stand in for a record's
// own date. A file from a 1957-1978 series is probably from those years; a
// record group spanning 1789-2023 says nothing useful, so it counts as undated.
const NARA_SERIES_MAX_YEARS = MAX_RANGE_SPAN_YEARS; // the same limit the date filter uses

// The record's date: when it was made, or the dates it covers. Many folders
// ("file units") have no date of their own, only the dates of the series
// they belong to; those are used when the series is short enough, and the
// details panel says so (dateNote).
function naraDate(r) {
  const made = (r.productionDates || []).filter((d) => d && d.year)
    .sort((x, y) => String(x.logicalDate).localeCompare(String(y.logicalDate)));
  if (made.length) return { date: naraSpan(made[0], made[made.length - 1]) };
  const covers = naraSpan(r.coverageStartDate, r.coverageEndDate) || naraSpan(r.inclusiveStartDate, r.inclusiveEndDate);
  if (covers) return { date: covers };
  // Folders from a microfilm publication (like the State Department decimal
  // files, "812.00/13651-14050") have no date of their own, and the dates of
  // their series are when the FILM was made (1961, 1971...), not when the
  // papers were written. The publication's title says what years the papers
  // cover ("..., 1910-1929."), so that is used instead; with no such span the
  // folder counts as undated. (Checked on real records: none of them has both a
  // production date and a coverage/inclusive date, so the order above is fine.)
  const film = (r.microformPublications || []).map((m) => m && m.title).find((t) => typeof t === "string") || "";
  if ((r.microformPublications || []).length) {
    const span = film.match(/,\s*((?:1\d{3}|20\d{2})(?:\s*[-–]\s*(?:1\d{3}|20\d{2}))?)\.?\s*$/);
    const years = span && yearRange(span[1]);
    if (!years || years.end - years.start > NARA_SERIES_MAX_YEARS) return { date: null };
    return {
      date: years.start === years.end ? String(years.start) : `${years.start}–${years.end}`,
      dateNote: `The folder has no date of its own; this is the span of the microfilm publication it comes from ("${film.replace(/^\S+\s+-\s+/, "")}").`,
    };
  }
  const nearestFirst = [...(r.ancestors || [])].sort((x, y) => (x.distance || 0) - (y.distance || 0));
  const dated = nearestFirst.find((a) => a.inclusiveStartDate && a.inclusiveStartDate.year);
  if (!dated) return { date: null };
  const start = dated.inclusiveStartDate.year;
  const end = (dated.inclusiveEndDate && dated.inclusiveEndDate.year) || start;
  if (end - start > NARA_SERIES_MAX_YEARS) return { date: null };
  return {
    date: start === end ? String(start) : `${start}–${end}`,
    dateNote: `The record has no date of its own; this is the date of the ${dated.levelOfDescription === "series" ? "series" : "group of records"} it belongs to ("${dated.title}").`,
  };
}

// Europeana's "year" is missing on many records, but they often carry date
// labels instead ("1913-02-09/1913-02-19"). Plain dates are used, all of them
// together as one span. Anything else in the list ("20. Jahrhundert",
// "1900-luku") is a century name, not a date, and is skipped.
//
// The "Europeana 1914-1918" collection (families' letters and souvenirs)
// also lists the day the family's item was added to Europeana (2013-11-08,
// 2014-02-24...) as a date. That is not when the letter was written, so for
// this collection dates in 2000 or later are dropped. (Checked on real
// records: "year" holds only the content years, and "timestamp_created" is
// Europeana's own saving date, 2019, so it is never used.)
const PLAIN_DATE_LABEL = /^\d{4}(-\d{2}(-\d{2})?)?(\/\d{4}(-\d{2}(-\d{2})?)?)?$/;
function europeanaDate(item) {
  const asText = (list) => (list || []).map((l) => (typeof l === "string" ? l : l && l.def));
  // Some records carry a placeholder like "0" here; only trust real years.
  const years = asText([].concat(item.year || [])).filter((y) => y && yearRange(String(y)));
  if (years.length) {
    const sorted = years.map(String).sort();
    return sorted[0] === sorted[sorted.length - 1] ? sorted[0] : `${sorted[0]}–${sorted[sorted.length - 1]}`;
  }
  const collection = asText(item.dataProvider).join(" ");
  let labels = asText(item.edmTimespanLabel).filter((l) => typeof l === "string" && PLAIN_DATE_LABEL.test(l));
  if (/europeana 1914-1918/i.test(collection)) labels = labels.filter((l) => Number(l.slice(0, 4)) < 2000);
  if (labels.length === 0) {
    // No plain date: fall back to the first other label with a readable year
    // (not the plain ones dropped above, and not a century name like "1900-luku").
    const other = asText(item.edmTimespanLabel).find(
      (l) => typeof l === "string" && !PLAIN_DATE_LABEL.test(l) && !/luku/i.test(l) && yearRange(l)
    );
    return other || null;
  }
  // Spans like "1911-08-06/1911-08-06" are split into their two dates.
  const days = labels.flatMap((l) => l.split("/")).sort();
  const [start, end] = [days[0], days[days.length - 1]];
  return end !== start ? `${start}–${end}` : start; // "1911-08-06/1911-08-06" -> "1911-08-06"
}

module.exports = { yearRange, fitsRange, MAX_RANGE_SPAN_YEARS, naraDate, europeanaDate };
