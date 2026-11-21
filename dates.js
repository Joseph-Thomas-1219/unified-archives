// dates.js — reading years out of messy archive dates.
// Used by server.js (date filters) and relevance.js (the period signal).

// Archives write dates every which way. This pulls out the years and returns
// the earliest and latest:
//   "1969/06/16"     -> 1969 to 1969
//   "ca. 1906-1920"  -> 1906 to 1920
//   "1848–1957"      -> 1848 to 1957
//   "1960s"          -> 1960 to 1969
//   "Unknown", "nd"  -> null (no readable year)
function yearRange(dateText) {
  if (typeof dateText !== "string") return null;
  const years = [];
  for (const match of dateText.matchAll(/(?<!\d)(1\d{3}|20\d{2})(s)?(?!\d)/g)) {
    const year = Number(match[1]);
    years.push(year);
    if (match[2] && year % 10 === 0) years.push(year + 9); // a decade like "1960s"
  }
  if (years.length === 0) return null;
  return { start: Math.min(...years), end: Math.max(...years) };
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
