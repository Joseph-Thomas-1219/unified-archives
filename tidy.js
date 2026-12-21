// tidy.js — small helpers that clean up the text archives send us, so it reads
// well on the page. Used by server.js; checked by tests/quick-fixes-check.js.

// "prints and photographs division" -> "Prints and Photographs Division"
// Works with accented letters too: "ciudad juárez" -> "Ciudad Juárez".
// A word starts after a space, "(", "-" or "/". The small words stay lowercase.
function titleCase(text) {
  const small = ["and", "of", "the", "for", "in", "on"];
  return text.replace(/(^|[\s(\-/])(\p{L}[\p{L}\p{M}'’]*)/gu, (match, before, word, offset) => {
    if (offset > 0 && small.includes(word)) return match;
    return before + word.charAt(0).toUpperCase() + word.slice(1);
  });
}

// Titles sometimes come with line breaks and tabs inside
// ("Pancho Villa ritorna!\n\t\t..."). This makes them one tidy line.
function tidyTitle(title) {
  return typeof title === "string" ? title.replace(/\s+/g, " ").trim() : title;
}

// Dates are shown the way the archive wrote them, which is sometimes a
// computer's way of writing:
//   "1918-01-01T00:00:00Z"                     -> "1918-01-01"
//   "1918-01-01T00:00:00 - 1919-12-31T00:00:00" -> "1918-01-01–1919-12-31"
//   "19181209"                                  -> "1918-12-09"
//   "1918/ /", "1918–.."                        -> "1918", "1918–"
//   "1916~" (approximately)                     -> "ca. 1916"
//   "1918]]" (stray bracket)                    -> "1918"
//   "[1910..1920]"                              -> "1910–1920"
// The years stay readable by dates.js; only the look changes.
function tidyDate(date) {
  if (typeof date !== "string") return date;
  let d = date.trim();
  d = d.replace(/T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?/g, ""); // times of day
  const compact = d.match(/^(\d{4})(\d{2})(\d{2})$/); // 19181209
  if (compact && +compact[2] >= 1 && +compact[2] <= 12 && +compact[3] >= 1 && +compact[3] <= 31) {
    d = `${compact[1]}-${compact[2]}-${compact[3]}`;
  }
  d = d.replace(/(\d)\s+-\s+(?=\d)/g, "$1–"); // "1918-01-01 - 1919-12-31"
  d = d.replace(/(\d{4}-\d{2}-\d{2})\/(?=\d{4}-\d{2}-\d{2})/g, "$1–"); // "1918-01-01/1919-12-31"
  d = d.replace(/^\[(.+\.\..+)\]$/, "$1").replace(/(\d)\.\.(?=\d)/g, "$1–"); // "[1910..1920]" -> "1910–1920"
  d = d.replace(/\s*[/–-]\s*\.\.\s*$/, "–"); // open end: "1918–.." or "1918/.."
  d = d.replace(/^\.\.\s*[/–-]\s*/, "–"); // open start: "../1918"
  d = d.replace(/(\s*\/\s*)+$/, ""); // empty end: "1918/ /"
  const approximate = /^\d[\d-]*~$/.test(d); // EDTF "approximately"
  if (approximate) d = "ca. " + d.slice(0, -1);
  if (!d.includes("[")) d = d.replace(/\]/g, ""); // a closing bracket with no opening one
  if (!d.includes("]")) d = d.replace(/\[/g, "");
  return d.trim() || null;
}

// A language name from a 2- or 3-letter code ("bg" -> "Bulgarian"), using
// Node's built-in language names. Returns null if the code isn't a known one.
let languageNamer = null;
function languageFromCode(code) {
  if (!/^[a-z]{2,3}$/i.test(code)) return null;
  try {
    languageNamer = languageNamer || new Intl.DisplayNames(["en"], { type: "language" });
    const name = languageNamer.of(code.toLowerCase());
    return name && name.toLowerCase() !== code.toLowerCase() ? name : null;
  } catch {
    return null;
  }
}

// Posters and broadsides: the archives often call them "Text" or "Image",
// but their subjects or formats say what they really are.
function looksLikePoster(words) {
  return (words || []).some((w) => typeof w === "string" && /\b(posters?|broadsides?)\b/i.test(w));
}

// "Poster" when the words say poster or broadside AND the type is text, image
// or missing; otherwise null. (A film or recording about posters stays as it is.)
function posterType(type, words) {
  const canBePoster = !type || type === "Text" || type === "Image";
  return canBePoster && looksLikePoster(words) ? "Poster" : null;
}

// For records with no type at all: a type from the format field, when it's clear.
const FORMAT_TYPES = [
  [/\b(posters?|broadsides?)\b/i, "Poster"],
  [/\b(photograph|photographs|photo|negatives?|prints?|daguerreotypes?|lantern slides?|postcards?|paintings?|drawings?|engravings?|lithographs?)\b|^image\//i, "Image"],
  [/\bmaps?\b|\batlas\b/i, "Map"],
  [/\b(manuscripts?|letters?|diaries|diary)\b/i, "Manuscript"],
  [/\b(sheet music|scores?)\b/i, "Sheet music"],
  [/\b(sound recordings?|phonograph|audio)\b|^audio\//i, "Audio"],
  [/\b(motion pictures?|films?|videos?)\b|^video\//i, "Film/Video"],
  [/\bnewspapers?\b/i, "Newspaper"],
  [/\b(books?|pamphlets?)\b/i, "Book"],
];
function typeFromFormats(formats) {
  for (const f of formats || []) {
    if (typeof f !== "string") continue;
    const hit = FORMAT_TYPES.find(([pattern]) => pattern.test(f));
    if (hit) return hit[1];
  }
  return null;
}

// DPLA's California thumbnails used to be at thumbnails.calisphere.org, which
// no longer exists. Calisphere now serves them at
// calisphere.org/crop/150x150/<collection number>/<picture code>. The
// collection number is inside DPLA's copy of the original record
// ("harvest_id_s": "79--78392ba7-..."). Without it there is no thumbnail,
// since a missing picture looks better than a broken one.
function calisphereThumbnail(url, originalRecord) {
  const old = typeof url === "string" && url.match(/^https?:\/\/thumbnails\.calisphere\.org\/clip\/\d+x\d+\/([0-9a-f]+)$/i);
  if (!old) return url;
  const raw = originalRecord && (typeof originalRecord === "string" ? originalRecord : originalRecord.stringValue);
  const collection = typeof raw === "string" && raw.match(/"harvest_id_s"\s*:\s*"(\d+)--/);
  return collection ? `https://calisphere.org/crop/150x150/${collection[1]}/${old[1]}` : null;
}

module.exports = { titleCase, tidyTitle, tidyDate, languageFromCode, looksLikePoster, posterType, typeFromFormats, calisphereThumbnail };
