// server.js — the "middleman" between your web page and the archives.
//
// What it does:
//   1. Shows the search page (public/index.html) when you visit http://localhost:3000,
//      and the site's other files in public/ (about page, robots.txt, icon)
//   2. When the page asks for /api/search?q=something, it searches DPLA, the
//      Library of Congress, Europeana and the National Archives at the same
//      time, tidies up their answers, and merges them into one list.
// The archives' keys stay here on the server; the web page never sees them.

const http = require("http");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib"); // makes answers smaller
const crypto = require("crypto"); // makes a short fingerprint of a file
const { yearRange, fitsRange, naraDate, europeanaDate } = require("./dates"); // reading years from messy dates
const relevance = require("./relevance"); // the order results are shown in
const { suggest } = require("./suggestions"); // "Also try" searches
const { UNITED_STATES, europeanaCountry, dplaCountry } = require("./countries"); // where items are kept
const { titleCase, tidyTitle, tidyDate, languageFromCode, looksLikePoster, posterType, typeFromFormats, calisphereThumbnail } = require("./tidy"); // tidying archive text
const { looksLikeFileCode, splitLongTitle, rewriteNewspaperTitle, folderLabel } = require("./folders"); // folders, file codes, newspaper pages
const { pageFile, passageUrls, readPassage } = require("./passages"); // where the words are on a newspaper page

const PORT = Number(process.env.PORT) || 3000; // a host (or a test copy) can choose another port
const DPLA_KEY = process.env.DPLA_API_KEY; // read from the .env file
const RESULTS_PER_SOURCE = 50; // extra, since near-duplicates get grouped into one card
const TIMEOUT_MS = 30000; // give up on one DPLA or Europeana request after 30 seconds (they usually answer in 1-2)
// DPLA, Europeana and the National Archives usually answer in 1-3 seconds, but
// loc.gov can take 10 to 60 for a search it hasn't seen. So the page gets its
// answer in two parts (see "Searching everything and merging"):
//   1. a first list, once every archive but the Library has answered, or
//      after FIRST_LIST_MS if one of those is slow too;
//   2. the whole list, once every archive has answered, or after WHOLE_LIST_MS.
// When there is nothing to show first, the visitor is still waiting, so the
// whole list comes after USER_WAIT_MS at the latest.
// An archive that is still working after that keeps going in the background,
// and its answer is saved. Meanwhile the page keeps checking, and offers a
// button to add those results if they arrive (see "Results that arrive late"
// in index.html).
const FIRST_LIST_MS = 5000;
const USER_WAIT_MS = 45000;
const WHOLE_LIST_MS = 75000;
const USER_AGENT = "UnifiedArchives/0.2 (free noncommercial primary source search)";

// ---------- Small helpers for messy archive data ----------

// Archives sometimes give one value and sometimes a list. This always returns one.
function first(value) {
  return Array.isArray(value) ? value[0] : value;
}

// Institution names can be plain text or { name: "..." }.
function nameOf(value) {
  const v = first(value);
  if (!v) return null;
  return typeof v === "string" ? v : v.name || null;
}

// Subjects, descriptions and formats arrive as text, lists of text, or lists
// like [{ name: "..." }] (DPLA) or [{ def: "..." }] (Europeana). This always
// returns a plain list of text.
function textList(value) {
  if (value == null) return [];
  const list = Array.isArray(value) ? value : [value];
  return list
    .map((v) => (typeof v === "string" ? v : v && (v.name || v.def || v.title)))
    .flat() // DPLA can answer { name: ["Oak Park", "Black Panther Party"] }
    .filter((v) => typeof v === "string" && v.trim());
}

// Languages arrive as names ("Spanish", DPLA), lowercase names ("spanish", the
// Library of Congress) or codes ("es", Europeana). This turns them all into
// names. "zxx" and "und" mean no language / unknown, so they're dropped.
const LANGUAGE_CODES = {
  en: "English", es: "Spanish", fr: "French", de: "German", it: "Italian", nl: "Dutch",
  pt: "Portuguese", sv: "Swedish", da: "Danish", no: "Norwegian", fi: "Finnish", pl: "Polish",
  cs: "Czech", hu: "Hungarian", el: "Greek", ru: "Russian", he: "Hebrew", la: "Latin",
  ca: "Catalan", eu: "Basque", gl: "Galician", ga: "Irish", cy: "Welsh", mul: "Multiple languages",
};
// Ways archives say "no language" (photos, objects) or "unknown"; dropped,
// so those results show as "Not stated" on the page.
const NO_LANGUAGE = new Set(["zxx", "und", "undetermined", "no linguistic content", "not applicable"]);
function languageNames(value) {
  const names = textList(value)
    .flatMap((v) => v.split(/[;,]/)) // "English ; Spanish" -> two languages
    .map((v) => v.trim().toLowerCase())
    .filter((v) => v && !NO_LANGUAGE.has(v))
    .map((v) => LANGUAGE_CODES[v] || languageFromCode(v) || titleCase(v)); // codes: "bg" -> Bulgarian
  return [...new Set(names)];
}

// Creators for display: up to 3 tidy names. "shearer, john" -> "John Shearer".
// Names with dates or parentheses ("Garry, Charles R., 1909-",
// "KPFA (Radio station : Berkeley, Calif.)") are left as the archive wrote
// them, since flipping those would garble them. Web addresses are dropped.
function tidyCreators(value) {
  return citationCreators(value).map((v) => {
    const parts = v.match(/^([^,()\d]+),\s*([^,()\d]+?)\.?$/); // exactly "Last, First"
    return parts ? `${parts[2].trim()} ${parts[1].trim()}` : v;
  });
}

// The same names in catalog order ("Shearer, John"), which is how a
// bibliography lists them. Used for citations and Zotero exports.
function citationCreators(value) {
  return [...new Set(
    textList(value)
      .flatMap((v) => v.split(/\s*;\s*/))
      .filter((v) => v && !/^https?:/i.test(v))
      .map((v) => (v === v.toLowerCase() ? titleCase(v) : v)) // all lowercase (loc.gov) -> Title Case
  )].slice(0, 3);
}

// Only allow normal web links (protects the page from odd or harmful links).
function safeLink(url) {
  const u = first(url);
  return typeof u === "string" && /^https?:\/\//i.test(u) ? u : null;
}

// The parts of a tidied record that the rest of the site expects to be text
// (or null). Numbers are turned into text; anything else is dropped.
const TEXT_PARTS = ["title", "date", "type", "institution", "rights", "collection", "description", "creator"];
function onlyText(item) {
  for (const part of TEXT_PARTS) {
    const value = item[part];
    if (value != null && typeof value !== "string") item[part] = typeof value === "number" ? String(value) : null;
  }
  item.title = item.title || "Untitled";
  return item;
}

// Tidy every record in an archive's answer with `clean`. A record that is
// missing or garbled is skipped, so it can't cost us the archive's other results.
function cleanAll(archive, records, clean) {
  const items = [];
  let skipped = 0;
  for (const record of Array.isArray(records) ? records : []) {
    try {
      items.push(onlyText(clean(record)));
    } catch {
      skipped += 1;
    }
  }
  if (skipped) console.warn(`${archive}: skipped ${skipped} record${skipped === 1 ? "" : "s"} that couldn't be read`);
  return items;
}

// The list with each thing only once. keyOf says what makes two things the same.
// seen: what has been kept already, when several lists share one memory.
function keepOnce(list, keyOf, seen = new Set()) {
  return list.filter((thing) => {
    const key = keyOf(thing);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
const itemKey = (item) => item.link || item.title;

// Sort items by their dates: those that fit the years asked for, and those
// without a readable date (kept aside). The rest are left out. Every archive
// uses this, so all follow one rule. With no years asked for, every item fits.
function sortByYears(items, range) {
  if (!range.from && !range.to) return { inRange: items, undatedItems: [] };
  const verdicts = items.map((item) => fitsRange(item.date, range)); // true, false, or null: can't tell
  return {
    inRange: items.filter((_, i) => verdicts[i] === true),
    undatedItems: items.filter((_, i) => verdicts[i] === null),
  };
}

// A web address with search settings added; empty settings are skipped.
function addressWith(base, settings) {
  const url = new URL(base);
  for (const [name, value] of Object.entries(settings)) {
    if (value != null) url.searchParams.set(name, value);
  }
  return url;
}

// Give up on a request after `ms` milliseconds, no matter what it's doing.
// Why our own timer: Node's built-in AbortSignal.timeout() fired almost five
// minutes late when loc.gov never answered (a 10-second limit gave up after
// 292 seconds), which froze whole searches. This plain timer is on time.
// `work` receives a signal that cancels the request when time runs out.
function withTimeLimit(ms, work) {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      const err = new Error("time limit reached");
      err.name = "TimeoutError";
      reject(err);
    }, ms);
  });
  return Promise.race([work(controller.signal), deadline]).finally(() => clearTimeout(timer));
}

// Wait until `promise` is done, but at most `ms` milliseconds, WITHOUT
// cancelling it. The visitor gets an answer in time, while a slow archive can
// still finish in the background (its answer is then saved for next time).
function waitAtMost(ms, promise) {
  let timer;
  const timeUp = new Promise((resolve) => { timer = setTimeout(resolve, ms); });
  return Promise.race([promise, timeUp]).finally(() => clearTimeout(timer));
}

// An error whose message is written for the visitor, so the page can show it as is.
function friendlyError(message) {
  const err = new Error(message);
  err.friendly = true;
  return err;
}

// "the Library of Congress" -> "The Library of Congress" (for the start of a sentence)
function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// What visitors see when an archive fails for a reason we can't explain better.
function couldNotComplete(nameInSentence) {
  return friendlyError(
    `${capitalize(nameInSentence)} couldn't complete this search just now. Searching again later may include its results.`
  );
}

// When every archive fails at once with this, the site itself has lost its
// internet connection (Node's fetch says "fetch failed" when it can't reach a
// server at all: no connection, the address can't be looked up, ...).
// Blaming each archive would be wrong, so the page gets one message instead.
function isConnectionError(err) {
  return Boolean(err && err.name === "TypeError" && /fetch failed/i.test(err.message));
}
const NO_CONNECTION =
  "The site couldn't reach any of the archives just now, which usually means its internet connection " +
  "dropped for a moment. Please try again in a minute.";

// Read an archive's answer as JSON. If it sent something else (for example a
// "you have been blocked" web page), report it in plain English instead of
// showing visitors a technical error.
async function readJson(response, nameInSentence) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    console.error(`${capitalize(nameInSentence)} sent something that isn't JSON (type: ${response.headers.get("content-type")})`);
    throw couldNotComplete(nameInSentence);
  }
}

// ---------- Type of material ----------
// Each archive names types its own way. These lists translate both into
// one shared set of labels, so a photo is "Image" whichever archive it came from.

const DPLA_TYPES = {
  "image": "Image",
  "text": "Text",
  "moving image": "Film/Video",
  "sound": "Audio",
  "physical object": "Object",
  "interactive resource": "Interactive",
  "collection": "Collection",
};

const LOC_TYPES = {
  "photo, print, drawing": "Image",
  "manuscript/mixed material": "Manuscript",
  "newspaper": "Newspaper",
  "book": "Book",
  "periodical": "Periodical",
  "map": "Map",
  "film, video": "Film/Video",
  "audio recording": "Audio",
  "notated music": "Sheet music",
  "legislation": "Legislation",
  "personal narrative": "Personal narrative",
  "archived website": "Web archive",
  "web page": "Web page",
};

function typeLabel(value, translations) {
  const v = first(value);
  if (typeof v !== "string") return null;
  return translations[v.toLowerCase()] || titleCase(v.toLowerCase());
}

// ---------- Remembering recent searches (the cache) ----------
// If someone repeats a search within an hour, reuse the answer instead of
// asking the archive again. This keeps us well under the archives' limits.

const CACHE_HOURS = 1;
const CACHE_MAX_ENTRIES = 500;
const cache = new Map();

// An answer with missing parts (one of the Library's searches failed, say) is
// kept only this long: long enough for the page's "add them" button, which
// uses the saved copy, but short, so a new search soon tries again.
const INCOMPLETE_KEEP_MS = 5 * 60 * 1000;

function fromCache(key) {
  const saved = cache.get(key);
  if (saved && Date.now() - saved.time < saved.keepMs) return saved.data;
  cache.delete(key);
  return null;
}

function saveToCache(key, data, keepMs = CACHE_HOURS * 60 * 60 * 1000) {
  if (cache.size >= CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value); // drop the oldest
  cache.set(key, { time: Date.now(), data, keepMs });
}

// One name for "this archive, these words, these years". Used for the cache,
// for sharing searches already underway, and for the progress line.
// (Whether undated results are wanted isn't part of it: each archive's answer
// keeps its undated items aside, so one answer serves both choices.)
function searchKey(source, query, range) {
  return `${source.name}|${query.toLowerCase()}|${range.from || ""}-${range.to || ""}`;
}

// ---------- Searches underway, and the progress line ----------
// If two visitors (or one visitor clicking twice) run the same search while
// it's still underway, the second waits for the first instead of asking the
// archive again.
const inFlight = new Map(); // search key -> the archive's answer, once it arrives

// What we know about each recent search, for the page's progress line:
// { state: "searching" | "ready" | "failed", started, ended } (times in ms).
const PROGRESS_MAX_ENTRIES = 1000;
const progress = new Map();

// message: for a search that failed because the Library is busy, saying so.
function noteProgress(key, state, message) {
  const now = Date.now();
  const earlier = progress.get(key);
  const started = state === "searching" || !earlier ? now : earlier.started;
  progress.delete(key); // re-adding moves it to the end, so the oldest is first
  progress.set(key, { state, started, ended: state === "searching" ? null : now, message });
  if (progress.size > PROGRESS_MAX_ENTRIES) progress.delete(progress.keys().next().value);
}

// The progress-line answer for one archive: { state, seconds }.
// "seconds" is how long the search has been running, or how long it took.
// When it is ready but a part is missing, "rest" says how that part is doing:
// "searching" (it is being asked for again) or "missing".
function searchProgress(key) {
  const record = progress.get(key);
  const seconds = record ? Math.round(((record.ended || Date.now()) - record.started) / 1000) : 0;
  const saved = fromCache(key);
  if (saved && saved.missing && saved.missing.length) {
    return { state: "ready", seconds, rest: inFlight.has(key) ? "searching" : "missing" };
  }
  if (saved) return { state: "ready", seconds };
  if (inFlight.has(key)) return { state: "searching", seconds };
  const recent = record && record.ended && Date.now() - record.ended < CACHE_HOURS * 60 * 60 * 1000;
  if (recent) return { state: record.state, seconds, ...(record.message ? { message: record.message } : {}) };
  return { state: "idle", seconds: 0 };
}

// Ask the archive, then save its answer and note progress. Runs to the end
// even after the visitor has stopped waiting (see WHOLE_LIST_MS).
function startSearch(source, key, query, range) {
  noteProgress(key, "searching");
  return trackSearch(source, key, query, range, source.search(query, range), true);
}

// How long to wait before the one automatic second try. When loc.gov fails a
// search it hasn't seen recently (it usually answers 503 after about 45
// seconds), asking again 30-75 seconds later has worked.
const RETRY_DELAY_MS = 30000;

// Follows one try at a search to its end: saves a good answer, notes progress,
// and (only for the first try, and only for archives that allow it) schedules
// ONE more try after a failure that might be temporary. While that second try
// waits and runs, it is the search "underway" for this key, so a visitor who
// searches again shares it, and the progress line keeps saying "searching".
// The same goes for an answer with a part missing (the Library's newspapers,
// say): what came through is used at once, and only the missing part gets the
// second try. If it works, the complete answer replaces the saved one.
function trackSearch(source, key, query, range, attempt, isFirstTry) {
  const work = attempt
    .then((answer) => {
      // Answers with missing parts are kept only briefly, so a later search
      // tries again. Answers from archives whose terms say not to (noCache)
      // are never saved.
      if (!source.noCache) saveToCache(key, answer, answer.incomplete ? INCOMPLETE_KEEP_MS : undefined);
      noteProgress(key, "ready");
      warnIfDataLooksOdd(source, answer.results);
      if (isFirstTry && answer.missing && answer.missing.length && answer.worthRetrying) {
        console.warn(`${source.name}: trying once more for its ${answer.missing.join(" and ")} in ${RETRY_DELAY_MS / 1000} seconds.`);
        const secondTry = pause(RETRY_DELAY_MS).then(() => source.search(query, range, answer.parts));
        trackSearch(source, key, query, range, secondTry, false); // replaces this one in inFlight
      }
      return answer;
    })
    .catch((err) => {
      if (isFirstTry && worthTryingAgain(source, err)) {
        console.warn(`${source.name} failed (${err.message}); trying once more in ${RETRY_DELAY_MS / 1000} seconds.`);
        const secondTry = pause(RETRY_DELAY_MS).then(() => source.search(query, range));
        trackSearch(source, key, query, range, secondTry, false); // replaces this one in inFlight
        // Visitors waiting on the first try get their other results now, with
        // a note that this archive's results may still come.
        const waiting = new Error("first try failed; trying again in the background");
        waiting.stillComing = true;
        throw waiting;
      }
      noteProgress(key, "failed", err.libraryBusy ? err.message : undefined);
      throw err;
    })
    .finally(() => {
      if (inFlight.get(key) === work) inFlight.delete(key); // not if a second try took its place
    });
  // Nobody may be waiting any more when it finishes; a late failure has
  // already been noted above, so don't let it stop the server.
  work.catch(() => {});
  inFlight.set(key, work);
  return work;
}

// Is a second try worth it? Only for archives that ask for it (loc.gov), only
// for failures that are often temporary there (marked by politeLocRequest:
// 503 and other server errors, time limits, answers that aren't JSON), and
// not when loc.gov has asked us to slow down or the per-minute limit is near.
function worthTryingAgain(source, err) {
  return Boolean(source.retryOnce && err && err.worthRetrying && !locIsBusy());
}

function pause(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// A quiet sign that an archive changed how it describes items: if most of
// its results suddenly have no title or no date, our cleaning code probably
// no longer reads its answers correctly. Only a note for whoever runs the site.
function warnIfDataLooksOdd(source, results) {
  if (!results || results.length < 10) return;
  const noTitle = results.filter((item) => !item.title || item.title === "Untitled").length;
  const noDate = results.filter((item) => !item.date).length;
  if (noTitle > results.length / 2) {
    console.warn(`Warning: ${noTitle} of ${results.length} ${source.name} results have no title. Has ${source.name} changed its data format?`);
  }
  if (noDate > results.length / 2) {
    console.warn(`Warning: ${noDate} of ${results.length} ${source.name} results have no date. Has ${source.name} changed its data format?`);
  }
}

// ---------- DPLA ----------

// DPLA's type, with two corrections: posters and broadsides are labeled
// "Poster" (DPLA calls them "text" or "image"), and records with no type at
// all get one from their format field when it says clearly what they are.
function dplaType(src) {
  const type = typeLabel(src.type, DPLA_TYPES);
  const poster = posterType(type, [...textList(src.subject), ...textList(src.format)]);
  if (poster) return poster;
  return type || typeFromFormats(textList(src.format));
}

function cleanDplaItem(doc) {
  const src = doc.sourceResource || {};
  const date = first(src.date);
  const rights = first(doc.rights) || first(src.rights) || null;

  return {
    title: tidyTitle(first(src.title)) || "Untitled",
    date: tidyDate(date ? date.displayDate || date.begin || null : null),
    type: dplaType(src),
    institution: nameOf(doc.dataProvider) || nameOf(doc.provider),
    // Where the item is kept, as a list (see countries.js).
    country: dplaCountry(nameOf(doc.provider), nameOf(doc.dataProvider)),
    // Calisphere thumbnails need DPLA's original record to be rewritten. If it
    // wasn't downloaded (date searches), the old address stays until
    // fixCalisphereThumbnails has looked those items up.
    thumbnail: safeLink(doc.originalRecord ? calisphereThumbnail(first(doc.object), doc.originalRecord) : first(doc.object)),
    rights: rights,
    rightsIsLink: Boolean(safeLink(rights)),
    link: safeLink(doc.isShownAt),
    source: "DPLA",
    // Used to rank results (relevance.js):
    subjects: textList(src.subject),
    description: textList(src.description).join(" "),
    formats: textList(src.format),
    creator: textList(src.creator).join("; "),
    languages: languageNames(src.language),
    // Shown in the card's details panel:
    creators: tidyCreators(src.creator),
    citationCreators: citationCreators(src.creator),
    places: textList(src.spatial).slice(0, 2),
    collection: textList(src.collection)[0] || null,
  };
}

// DPLA ranks mostly by how closely the title matches, so a pile of photos
// titled exactly like the search can fill the whole top 50. To get a real mix,
// we also ask separately for the top few of each of these types.
const DPLA_EXTRA_TYPES = [
  { type: "text", count: 10 },
  { type: "sound", count: 5 },
  { type: "moving image", count: 5 },
];

async function searchDpla(query, range) {
  if (range.from || range.to) return searchDplaByDate(query, range);

  const [main, ...extras] = await Promise.allSettled([
    searchDplaOnce(query, null, RESULTS_PER_SOURCE),
    ...DPLA_EXTRA_TYPES.map((t) => searchDplaOnce(query, t.type, t.count)),
  ]);
  if (main.status === "rejected") throw main.reason; // the main search must work
  // If an extra search fails, just skip it.
  const lists = [main.value.results, ...extras.filter((e) => e.status === "fulfilled").map((e) => e.value.results)];
  return { total: main.value.total, results: mixTypes(lists) };
}

// The same item can turn up in the main list and a type list; keep it once.
// Then take turns: main #1, text #1, sound #1, film #1, main #2, ...
function mixTypes(lists) {
  const seen = new Set();
  return takeTurns(lists.map((list) => keepOnce(list, itemKey, seen)));
}

// One request to DPLA. "params" are the search settings; empty ones are skipped.
async function dplaRequest(params, ids = null) {
  // With `ids` ("a,b,c"), DPLA gives just those items.
  const url = addressWith("https://api.dp.la/v2/items" + (ids ? "/" + ids : ""), { ...params, api_key: DPLA_KEY });

  return withTimeLimit(TIMEOUT_MS, async (signal) => {
    const response = await fetch(url, { signal });
    if (response.status === 401 || response.status === 403) {
      throw friendlyError("DPLA rejected the API key. Check the key in your .env file.");
    }
    if (!response.ok) {
      console.error(`DPLA answered with status ${response.status}`);
      throw couldNotComplete("DPLA");
    }
    return readJson(response, "DPLA");
  });
}

// One DPLA search, optionally limited to one type of material.
async function searchDplaOnce(query, type, count) {
  const data = await dplaRequest({ q: query, page_size: count, "sourceResource.type": type });
  return {
    total: data.count || 0,
    results: cleanAll("DPLA", data.docs, cleanDplaItem),
  };
}

// Calisphere's old thumbnail addresses (thumbnails.calisphere.org) no longer
// work, and the new ones need a number found only in DPLA's original record,
// which is too big to download for 2,000 date-search items. So once the
// results to show are chosen, ONE extra request asks DPLA for just those
// items' original records. If that fails, the thumbnails are dropped (a
// missing picture looks better than a broken one) and the search carries on.
async function fixCalisphereThumbnails(items, idByThumbnail) {
  const old = items.filter((item) => item.thumbnail && /^https?:\/\/thumbnails\.calisphere\.org\//i.test(item.thumbnail));
  if (old.length === 0) return;
  const ids = [...new Set(old.map((item) => idByThumbnail.get(item.thumbnail)).filter(Boolean))];
  const records = new Map(); // old thumbnail address -> original record
  if (ids.length > 0) {
    try {
      const data = await dplaRequest({}, ids.join(",")) // (asked for by id, DPLA accepts no "fields");
      for (const doc of data.docs || []) records.set(first(doc.object), doc.originalRecord);
    } catch (err) {
      console.error("DPLA's Calisphere thumbnail lookup failed:", err.message);
    }
  }
  for (const item of old) item.thumbnail = safeLink(calisphereThumbnail(item.thumbnail, records.get(item.thumbnail)));
}

// ---------- DPLA with a date range ----------
// DPLA's own date filter only sees standardized dates, which most records
// lack (e.g. the Sacramento photos only say "1969/06/16"). For "black panthers"
// 1965-1975 it finds 80 of 732 matching items. So instead we download up to
// 2,000 matches (4 requests of 500, only the fields we show; ~1-2 seconds)
// and read every date ourselves.

const DPLA_PAGE_SIZE = 500; // the most DPLA allows per request
const DPLA_DOWNLOAD_PAGES = 4; // 4 x 500 = up to 2,000 matches checked
const DPLA_FIELDS = [
  "id", "isShownAt", "object", "rights", "dataProvider", "provider",
  "sourceResource.title", "sourceResource.date", "sourceResource.type", "sourceResource.rights",
  // for ranking:
  // (DPLA only accepts subject headings as "sourceResource.subject.name")
  "sourceResource.subject.name", "sourceResource.description", "sourceResource.format", "sourceResource.creator",
  "sourceResource.language.name", "sourceResource.spatial.name", "sourceResource.collection.title",
].join(",");

async function searchDplaByDate(query, range) {
  const page = (n) => dplaRequest({ q: query, page_size: DPLA_PAGE_SIZE, page: n, fields: DPLA_FIELDS });

  const firstPage = await page(1); // without the first page there's nothing to show
  const totalMatches = firstPage.count || 0;
  const pageCount = Math.min(DPLA_DOWNLOAD_PAGES, Math.ceil(totalMatches / DPLA_PAGE_SIZE));
  // If one of the other pages fails, keep the pages that worked rather than
  // losing all of DPLA's results.
  const otherAnswers = await Promise.allSettled(
    Array.from({ length: Math.max(0, pageCount - 1) }, (_, i) => page(i + 2))
  );
  const otherPages = otherAnswers.filter((a) => a.status === "fulfilled").map((a) => a.value);
  let failedRequests = otherAnswers.length - otherPages.length;
  const downloaded = [firstPage, ...otherPages].flatMap((p) => p.docs || []).filter(Boolean);
  const checkedAll = downloaded.length >= totalMatches;

  // Too many matches to check them all: also use DPLA's own date filter,
  // which reaches beyond the 2,000 for items that do have standardized dates.
  const notes = [];
  let fromDplaFilter = [];
  if (!checkedAll) {
    try {
      const filtered = await dplaRequest({
        q: query,
        page_size: DPLA_PAGE_SIZE,
        fields: DPLA_FIELDS,
        "sourceResource.date.after": range.from,
        "sourceResource.date.before": range.to,
      });
      fromDplaFilter = (filtered.docs || []).filter(Boolean);
    } catch (err) {
      failedRequests += 1; // optional extra; carry on with what we have
      console.error("DPLA's date-filtered request failed:", err.message);
    }
    notes.push(
      `DPLA has ${totalMatches.toLocaleString()} matches; dates were checked for the top ` +
        `${downloaded.length.toLocaleString()}. Add more search words to narrow it.`
    );
  }
  if (failedRequests > 0) {
    notes.push("Part of DPLA's results couldn't be downloaded just now, so some dated DPLA items may be missing. Searching again in a few minutes may include them.");
  }

  // Keep each item once, then sort them by their dates.
  const unique = keepOnce([...downloaded, ...fromDplaFilter], (raw) => raw.id);
  const { inRange, undatedItems } = sortByYears(cleanAll("DPLA", unique, (raw) => cleanDplaItem(unflatten(raw))), range);

  // (The thumbnail addresses here still need the Calisphere fix, below.)
  const idByThumbnail = new Map([...downloaded, ...fromDplaFilter].map((raw) => [raw["object"], raw.id]));

  // Same mix of material as an ordinary search, picked from the in-range items.
  const ofType = (label, count) => inRange.filter((item) => item.type === label).slice(0, count);
  const results = mixTypes([
    inRange.slice(0, RESULTS_PER_SOURCE),
    ofType("Text", 10),
    ofType("Audio", 5),
    ofType("Film/Video", 5),
  ]);

  const undatedResults = keepUndated(undatedItems);
  await fixCalisphereThumbnails([...results, ...undatedResults], idByThumbnail);

  return {
    total: inRange.length,
    results,
    undated: undatedItems.length,
    undatedResults,
    notes,
    incomplete: failedRequests > 0, // so it is saved only briefly (INCOMPLETE_KEEP_MS)
  };
}

// Items with no readable date are left out of a date-range search, unless the
// visitor asks to include them (undated=1). Each archive keeps its top few
// aside, marked, so the same saved answer works either way.
const UNDATED_PER_SOURCE = 25; // fewer than the dated ones, since they may not fit the range
function keepUndated(items) {
  return items.slice(0, UNDATED_PER_SOURCE).map((item) => ({ ...item, undated: true }));
}

// When we ask DPLA for only some fields, it answers with flat names like
// "sourceResource.title". This rebuilds the usual nested shape so
// cleanDplaItem can read it.
function unflatten(flat) {
  const doc = {};
  for (const [name, value] of Object.entries(flat)) {
    const parts = name.split(".");
    let spot = doc;
    for (const part of parts.slice(0, -1)) spot = spot[part] = spot[part] || {};
    spot[parts[parts.length - 1]] = value;
  }
  return doc;
}

// ---------- Library of Congress ----------

// The Library's rules allow 20 requests a minute, and going over blocks the
// site for an hour (loc.gov/apis/json-and-yaml/working-within-limits/). So:
//   - the whole site makes at most LOC_PER_MINUTE requests in any minute,
//     and says "busy" right away instead of going over,
//   - requests start at least a second apart (they may overlap: a slow one
//     doesn't hold up the next),
//   - after a "too many requests" answer (429), we leave loc.gov alone for a while.
const LOC_PER_MINUTE = 15; // below the Library's 20, to leave some room
const LOC_GAP_MS = 1000;
// How long one request may run. Searches the Library hasn't seen recently have
// taken 41 seconds (photos), 32 (manuscripts) and 44 (books) and still worked.
// Nobody waits for it: the other archives' results are already on the page.
const LOC_HARD_LIMIT_MS = 60000;
const LOC_PAUSE_MS = 60 * 60 * 1000; // how long to leave loc.gov alone after a 429: as long as its block lasts
const LOC_BUSY = "The Library of Congress is busy right now. Try again in a few minutes to include its results.";
const LOC_PAUSED = "The Library of Congress has asked this site to slow down, so its results are left out for up to an hour.";
let locLine = Promise.resolve(); // requests wait here for their start time
let lastLocRequest = 0;
let locWaiting = 0; // requests in line that haven't started yet
let locStarts = []; // when each request of the last minute started (ms)
let locPausedUntil = 0; // time (ms) before which we don't ask loc.gov anything

// True while loc.gov has asked us to slow down, or when `needed` more
// requests would go over the per-minute limit. Requests already waiting
// in line count too, since they will start within the minute.
function locIsBusy(needed = LOC_FORMATS.length) {
  const minuteAgo = Date.now() - 60000;
  locStarts = locStarts.filter((time) => time > minuteAgo);
  return Date.now() < locPausedUntil || locStarts.length + locWaiting + needed > LOC_PER_MINUTE;
}

// Why we aren't asking the Library right now, in words for the visitor.
function locBusyMessage() {
  return Date.now() < locPausedUntil ? LOC_PAUSED : LOC_BUSY;
}
function locBusyError() {
  const err = friendlyError(locBusyMessage());
  err.libraryBusy = true; // so the page can say so (see trackSearch)
  return err;
}

// Marks an error as one that is often temporary at loc.gov, so the search
// gets one more try later (see trackSearch).
function temporary(err) {
  err.worthRetrying = true;
  return err;
}

// Waits for its start time, then asks the Library and returns its answer (the JSON).
// The time limit starts when the request starts, and covers reading the answer too.
function politeLocRequest(url) {
  if (locIsBusy(1)) {
    return Promise.reject(locBusyError());
  }
  locWaiting += 1;
  // The line only spaces out the start times; it doesn't wait for answers.
  const myStart = locLine.then(async () => {
    const wait = lastLocRequest + LOC_GAP_MS - Date.now();
    if (wait > 0) await pause(wait);
    lastLocRequest = Date.now();
    locWaiting -= 1;
    locStarts.push(lastLocRequest);
  });
  locLine = myStart;
  return myStart.then(() => {
    // loc.gov may have asked us to slow down while this request waited in line.
    if (Date.now() < locPausedUntil) throw locBusyError();
    const startedAt = Date.now();
    return withTimeLimit(LOC_HARD_LIMIT_MS, async (signal) => {
      const response = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal });
      if (response.status === 429) {
        locPausedUntil = Date.now() + LOC_PAUSE_MS;
        console.warn("The Library of Congress asked us to slow down (429). Pausing requests to it for an hour.");
        throw locBusyError();
      }
      if (!response.ok) {
        const seconds = Math.round((Date.now() - startedAt) / 1000);
        console.error(`The Library of Congress answered with status ${response.status} after ${seconds} seconds`);
        const err = couldNotComplete("the Library of Congress");
        throw response.status >= 500 ? temporary(err) : err; // 503 and the like often pass
      }
      // Not JSON: usually an error page from loc.gov's own servers.
      return readJson(response, "the Library of Congress").catch((err) => { throw temporary(err); });
    }).catch((err) => {
      throw err.name === "TimeoutError" ? temporary(err) : err;
    });
  });
}

// The Library's "dates" field is the most consistent one: "1908",
// "1951-08-08" for a newspaper issue, or "[1848 TO 1957]" for a range.
// Ranges become "1848–1957".
function cleanLocDate(text) {
  if (typeof text !== "string") return null;
  return text.replace(/[\[\]]/g, "").replace(" TO ", "–").trim() || null;
}

// The Library lists every format an item has, in no useful order: a digitized
// book with photographs in it says ["photo, print, drawing", "book"]. So a
// book counts as a book. Its catalog cards for sound recordings and the like
// are pictures of cards (format "photo, print, drawing"), so they get their
// own label rather than "Image".
function locType(r) {
  const formats = textList(r.original_format).map((f) => f.toLowerCase());
  if (textList(r.partof).some((p) => /card catalog/i.test(p))) return "Catalog card";
  if (formats.includes("book")) return "Book";
  return typeLabel(r.original_format, LOC_TYPES);
}

function cleanLocItem(r) {
  const item = r.item || {};
  const division = textList(r.partof).find((p) => p.includes("division"));
  const rights = first(item.rights_advisory) || first(item.rights) || first(r.rights) || null;
  const thumb = safeLink(r.image_url);
  const rawTitle = tidyTitle(first(r.title)) || "Untitled";

  // A newspaper page: "Image 12 of The evening world (...), November 5, 1918"
  // becomes "The Evening World (...), November 5, 1918, page 12". Its
  // description is only the first words of the page's scanned text (often an
  // advertisement), not the words you searched for, so it is not shown.
  // The lines around those words come separately (see addPassages).
  const isNewspaper = textList(r.original_format).includes("newspaper");
  const title = isNewspaper ? rewriteNewspaperTitle(rawTitle) : rawTitle;

  // A manuscript folder: the Library says it has pages inside ("segments").
  // It says the same of books, atlases and the like, which aren't folders.
  const type = locType(r);
  const pages = Number(r.resources && r.resources[0] && r.resources[0].files);
  const isFolder = type === "Manuscript" && r.hassegments === true && pages > 1;
  // A long "collection; series; folder" title: the card leads with the part
  // that says what the folder holds, and "From:" names the collection.
  const longTitle = isFolder ? splitLongTitle(title) : null;

  return {
    title,
    cardTitle: longTitle ? longTitle.main : null,
    fromLine: longTitle ? `From: ${longTitle.from}` : null,
    isFolder,
    folderLabel: isFolder ? folderLabel(pages) : null,
    date: tidyDate(cleanLocDate(first(r.dates)) || r.date || null),
    type,
    institution: division ? `Library of Congress, ${titleCase(division)}` : "Library of Congress",
    country: [UNITED_STATES],
    thumbnail: thumb ? thumb.split("#")[0] : null, // drop the "#h=..&w=.." size note
    rights: rights,
    rightsIsLink: Boolean(safeLink(rights)),
    link: safeLink(r.url) || safeLink(r.id),
    source: "Library of Congress",
    // Used to rank results (relevance.js):
    subjects: textList(r.subject),
    description: isNewspaper ? "" : textList(r.description).join(" "),
    formats: [...textList(r.original_format), ...textList(r.partof)],
    ...(isNewspaper ? { pageFile: pageFile(r) } : {}), // for addPassages
    creator: textList(r.contributor).join("; "),
    languages: languageNames(r.language),
    // Shown in the card's details panel. The Library writes places and
    // collections in lowercase ("chicago", "look collection").
    creators: tidyCreators(r.contributor),
    citationCreators: citationCreators(r.contributor),
    places: textList(r.location).slice(0, 2).map((p) => titleCase(p)),
    collection: locCollection(r),
  };
}

// The collection an item belongs to, from the Library's "partof" list
// (which mixes divisions and collections): "look collection" -> "Look Collection".
function locCollection(r) {
  const name = textList(r.partof).find((p) => p.includes("collection") && !p.includes("division"));
  return name ? titleCase(name) : null;
}

// The Library's all-in-one search (loc.gov/search/) also searches millions of
// newspaper pages word by word, so it often takes 30-45 seconds and then
// fails (503). Its searches for one kind of material are faster (usually
// 3-40 seconds for a new search), so we ask for these three separately, at
// the same time, and mix them.
const LOC_FORMATS = ["photos", "manuscripts", "maps"];

// Books and newspapers (each about 35-60 seconds) are slower, and
// their 2 requests would use up the Library's limit sooner, so they are
// searched only when a visitor asks, with a button under the results
// (see handleNewspaperSearch).
// Fewer of each, so old newspaper pages don't crowd out everything else.
const LOC_SLOW_FORMATS = ["books", "newspapers"];
const LOC_SLOW_PER_FORMAT = 20;

function locFormatUrl(format, query, range, perFormat) {
  const url = new URL(`https://www.loc.gov/${format}/`);
  url.searchParams.set("q", query);
  url.searchParams.set("fo", "json");
  url.searchParams.set("c", perFormat);
  url.searchParams.set("at", "results,pagination"); // only the parts we use
  // Only items you can actually look at online (skips catalog-only entries).
  url.searchParams.set("fa", "online-format:image");
  // The Library's own date filter works well, since its dates are tidy.
  // It needs both ends, so a blank one becomes year 1000 or 2100.
  if (range.from || range.to) {
    url.searchParams.set("dates", `${range.from || 1000}/${range.to || 2100}`);
  }
  return url;
}

// The main Library search: photos, manuscripts and maps.
// parts: only when asking again for what was missing (see searchLocFormats).
function searchLoc(query, range, parts) {
  // Check for room for all of them at once, so a search isn't left half done.
  if (locIsBusy(LOC_FORMATS.length - (parts ? parts.size : 0))) return Promise.reject(locBusyError());
  return searchLocFormats(LOC_FORMATS, RESULTS_PER_SOURCE, query, range, parts).then((answer) => {
    if (answer.missing.length > 0) {
      answer.notes = [`The Library of Congress's ${answer.missing.join(" and ")} didn't come through this time, so they are missing from this list. ` +
        "Searching again in a few minutes may include them."];
    }
    return answer;
  });
}

// Books and newspapers, asked for with their button. Since the visitor asked,
// it only needs room in this minute for its own two requests.
function searchLocSlow(query, range, parts) {
  if (locIsBusy(LOC_SLOW_FORMATS.length - (parts ? parts.size : 0))) return Promise.reject(locBusyError());
  return searchLocFormats(LOC_SLOW_FORMATS, LOC_SLOW_PER_FORMAT, query, range, parts).then(async (answer) => {
    await addPassages([...answer.results, ...(answer.undatedResults || [])], query);
    // Marked, so the page can count them when it adds them to the list.
    answer.results.forEach((item) => { item.sourcePart = "Library of Congress books and newspapers"; });
    (answer.undatedResults || []).forEach((item) => { item.sourcePart = "Library of Congress books and newspapers"; });
    return answer;
  });
}

// Newspaper pages are found by the words printed on them. This asks the
// Library's text service for the lines around those words, and keeps them with
// each page. An extra: if it fails, the pages are shown (and saved for an hour, like
// any answer) without their lines, since searching again would cost far more.
//
// The text service has its own limit (150 requests a minute, apart from the 20
// for searches). One search needs at most 4 requests here (20 newspaper pages, 5 at a
// time), and LOC_PER_MINUTE allows about 7 of these searches a minute, so we
// stay far below it.
const PASSAGE_LIMIT_MS = 10000; // it usually answers in 2-5 seconds
const PASSAGE_PAUSE_MS = 60 * 60 * 1000; // going over its limit blocks us for an hour
let passagesPausedUntil = 0;

async function addPassages(items, query) {
  const pages = items.filter((item) => item.pageFile && !item.passage); // (some may have theirs from an earlier try)
  if (pages.length === 0) return;
  const files = [...new Set(pages.map((item) => item.pageFile))];
  const found = {}; // page file -> the Library's answer for it
  await Promise.all(passageUrls(files, query).map(async (url) => {
    try {
      Object.assign(found, await askTextService(url));
    } catch (err) {
      console.warn(`Library of Congress: no newspaper passages this time (${err.message})`);
    }
  }));
  for (const item of pages) {
    const read = readPassage(found[item.pageFile]);
    if (!read) continue;
    item.passage = read.passage; // shown on the card
    item.pageMatch = { text: read.text, counts: read.counts }; // used to rank it (relevance.js)
  }
}

async function askTextService(url) {
  if (Date.now() < passagesPausedUntil) throw new Error("waiting, because the Library asked us to slow down");
  return withTimeLimit(PASSAGE_LIMIT_MS, async (signal) => {
    const response = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal });
    if (response.status === 429) passagesPausedUntil = Date.now() + PASSAGE_PAUSE_MS;
    if (!response.ok) throw new Error(`status ${response.status}`);
    return readJson(response, "the Library of Congress");
  });
}

// Asks for each kind of material separately and mixes the answers.
// have: the parts that already came through in an earlier try (that answer's
// "parts"), so only the missing ones are asked for.
async function searchLocFormats(formats, perFormat, query, range, have = new Map()) {
  const parts = new Map(have); // "photos" -> { items, total }
  const failures = [];
  await Promise.all(formats.filter((format) => !have.has(format)).map(async (format) => {
    try {
      const data = await politeLocRequest(locFormatUrl(format, query, range, perFormat));
      parts.set(format, {
        items: cleanAll("Library of Congress", data.results, cleanLocItem),
        total: (data.pagination && data.pagination.of) || 0,
      });
    } catch (err) {
      console.warn(`Library of Congress: its ${format} search failed (${err.message})`);
      failures.push(err);
    }
  }));
  // Only when every part failed is it a failure; otherwise show what came back.
  if (parts.size === 0) throw failures[0];
  const worked = formats.filter((format) => parts.has(format)).map((format) => parts.get(format));
  const missing = formats.filter((format) => !parts.has(format)); // e.g. ["photos"]

  // Take turns between the kinds of material (see takeTurns, below), so each
  // gets a fair share. The same item can turn up in two lists (a map in a
  // manuscript collection), so keep only the first.
  const mixed = keepOnce(takeTurns(worked.map((part) => part.items)), itemKey).slice(0, RESULTS_PER_SOURCE);
  // The Library has already filtered by date; this double-checks.
  const { inRange, undatedItems } = sortByYears(mixed, range);
  const total = worked.reduce((sum, part) => sum + part.total, 0);

  return {
    total,
    results: inRange,
    undated: undatedItems.length,
    undatedResults: keepUndated(undatedItems),
    incomplete: missing.length > 0, // so it is saved only briefly (INCOMPLETE_KEEP_MS)
    missing,
    parts, // for asking again for only the missing ones (see trackSearch)
    worthRetrying: failures.some((err) => err.worthRetrying),
  };
}


// ---------- Europeana ----------
// Europeana gathers records from thousands of European libraries, archives
// and museums. Like DPLA, it needs a key (EUROPEANA_API_KEY in .env), which
// we send in a header so it never appears in a link.

const EUROPEANA_KEY = process.env.EUROPEANA_API_KEY;
const EUROPEANA_PAGE_SIZE = 100; // the most Europeana allows per request
const EUROPEANA_DOWNLOAD_PAGES = 5; // with a date range: up to 500 matches checked

const EUROPEANA_TYPES = {
  "TEXT": "Text",
  "IMAGE": "Image",
  "SOUND": "Audio",
  "VIDEO": "Film/Video",
  "3D": "Object",
};

// Europeana's own page for an item. Its links come with tracking codes that
// include our key, so we keep only the plain address.
function europeanaPage(guid) {
  const link = safeLink(guid);
  return link ? link.split("?")[0] : null;
}

// Europeana repeats each place in many languages ("Mexiko", "Мексика",
// "México", ...). Use the English names if there are any, then Spanish,
// then whatever comes first. Up to 2 places.
function europeanaPlaces(item) {
  const byLanguage = item.edmPlaceLabelLangAware || {};
  const pick = byLanguage.en || byLanguage.es || byLanguage.def || Object.values(byLanguage)[0] || [];
  return [...new Set(textList(pick))].slice(0, 2);
}

// Europeana also repeats each subject heading in up to 27 languages
// ("Postkarte, Fotografie, Revolution, Vykort, Fotografi, ..."). Its
// edmConceptPrefLabelLangAware field sorts them by language, e.g.
// { en: ["Postcard", "Photograph"], sv: ["Vykort", "Fotografi"], ... }.
// We show one language: English, Spanish, or the record's own language.
// Some headings exist only in the record's own language (a Spanish record had
// "México-Historia-1810-1821" only under "es"), so if one of those lists is
// longer, it wins; on a tie, English comes first, then Spanish.
// Records without that field keep their plain labels.
function europeanaSubjects(item) {
  const byLanguage = item.edmConceptPrefLabelLangAware || {};
  const ownLanguage = first(item.language);
  const choices = ["en", "es", ownLanguage, "def"]
    .map((code) => [...new Set(textList(byLanguage[code]))])
    .filter((labels) => labels.length > 0);
  if (choices.length === 0) return [...new Set(textList(item.edmConceptLabel))];
  // The longest list; on a tie the earlier one (English before Spanish ...).
  return choices.reduce((best, labels) => (labels.length > best.length ? labels : best));
}

function cleanEuropeanaItem(item) {
  const rights = first(item.rights) || null;
  return {
    title: tidyTitle(first(item.title)) || "Untitled",
    date: tidyDate(europeanaDate(item)),
    type: looksLikePoster(europeanaSubjects(item)) && /^(TEXT|IMAGE)$/.test(item.type) ? "Poster" : EUROPEANA_TYPES[item.type] || null,
    institution: first(item.dataProvider) || first(item.provider) || null,
    country: europeanaCountry(item.country),
    thumbnail: safeLink(item.edmPreview),
    rights: rights,
    rightsIsLink: Boolean(safeLink(rights)),
    // Link to the holding institution's own page; Europeana's page if there isn't one.
    link: safeLink(item.edmIsShownAt) || europeanaPage(item.guid),
    source: "Europeana",
    // Used to rank results (relevance.js) and shown in the details panel.
    subjects: europeanaSubjects(item),
    description: textList(item.dcDescription).join(" "),
    formats: [],
    creator: textList(item.dcCreator).join("; "),
    // Europeana's language is often the language of the catalog record
    // (e.g. Swedish for a Swedish museum's photo), not of the item itself.
    languages: languageNames(item.language),
    // Shown in the card's details panel. Europeana's collection names are
    // internal codes ("342_Hispana_IURISDigital"), so they're left out.
    creators: tidyCreators(item.dcCreator),
    citationCreators: citationCreators(item.dcCreator),
    places: europeanaPlaces(item),
    collection: null,
  };
}

async function europeanaRequest(params) {
  const url = addressWith("https://api.europeana.eu/record/v2/search.json", params);
  return withTimeLimit(TIMEOUT_MS, async (signal) => {
    const response = await fetch(url, { headers: { "X-Api-Key": EUROPEANA_KEY }, signal });
    if (response.status === 401 || response.status === 403) {
      throw friendlyError("Europeana rejected the API key. Check EUROPEANA_API_KEY in your .env file.");
    }
    if (!response.ok) {
      console.error(`Europeana answered with status ${response.status}`);
      throw couldNotComplete("Europeana");
    }
    return readJson(response, "Europeana");
  });
}

async function searchEuropeana(query, range) {
  if (range.from || range.to) return searchEuropeanaByDate(query, range);
  const data = await europeanaRequest({ query, rows: RESULTS_PER_SOURCE, profile: "standard" });
  return {
    total: data.totalResults || 0,
    results: cleanAll("Europeana", data.items, cleanEuropeanaItem),
  };
}

// With a date range: Europeana's own year filter misses records that have no
// "year" (44 of the top 100 for "mexican revolution"), so, as with DPLA, we
// download up to 500 matches and read each date ourselves.
async function searchEuropeanaByDate(query, range) {
  // Europeana counts results from 1, so pages start at 1, 101, 201, ...
  const page = (n) => europeanaRequest({ query, rows: EUROPEANA_PAGE_SIZE, start: 1 + (n - 1) * EUROPEANA_PAGE_SIZE, profile: "standard" });

  const firstPage = await page(1);
  const totalMatches = firstPage.totalResults || 0;
  const pageCount = Math.min(EUROPEANA_DOWNLOAD_PAGES, Math.ceil(totalMatches / EUROPEANA_PAGE_SIZE));
  // As with DPLA: if one of the other pages fails, keep the pages that worked.
  const otherAnswers = await Promise.allSettled(
    Array.from({ length: Math.max(0, pageCount - 1) }, (_, i) => page(i + 2))
  );
  const otherPages = otherAnswers.filter((a) => a.status === "fulfilled").map((a) => a.value);
  let failedRequests = otherAnswers.length - otherPages.length;
  const downloaded = [firstPage, ...otherPages].flatMap((p) => p.items || []).filter(Boolean);

  // Too many matches to check them all: also add Europeana's own year filter,
  // which reaches further for records that do have a year.
  const notes = [];
  let fromEuropeanaFilter = [];
  if (downloaded.length < totalMatches) {
    try {
      const filtered = await europeanaRequest({
        query,
        rows: EUROPEANA_PAGE_SIZE,
        profile: "standard",
        qf: `YEAR:[${range.from || "*"} TO ${range.to || "*"}]`,
      });
      fromEuropeanaFilter = (filtered.items || []).filter(Boolean);
    } catch (err) {
      failedRequests += 1; // optional extra; carry on with what we have
      console.error("Europeana's date-filtered request failed:", err.message);
    }
    notes.push(
      `Europeana has ${totalMatches.toLocaleString()} matches; dates were checked for the top ` +
        `${downloaded.length.toLocaleString()}. Add more search words to narrow it.`
    );
  }
  if (failedRequests > 0) {
    notes.push("Part of Europeana's results couldn't be downloaded just now, so some dated Europeana items may be missing. Searching again in a few minutes may include them.");
  }

  const unique = keepOnce([...downloaded, ...fromEuropeanaFilter], (raw) => raw.id);
  const { inRange, undatedItems } = sortByYears(cleanAll("Europeana", unique, cleanEuropeanaItem), range);

  return {
    total: inRange.length,
    results: inRange.slice(0, RESULTS_PER_SOURCE),
    undated: undatedItems.length,
    undatedResults: keepUndated(undatedItems),
    notes,
    incomplete: failedRequests > 0, // so it is saved only briefly (INCOMPLETE_KEEP_MS)
  };
}

// ---------- National Archives (NARA) ----------
// The U.S. National Archives Catalog: federal records (Congress, the courts,
// government agencies) and the presidential libraries. It needs a key
// (NARA_API_KEY in .env), sent in a header so it never appears in a link.
//
// Two of its rules differ from the other archives
// (https://www.archives.gov/research/catalog/help/api):
//   - "Please do not cache or store any content returned by the API." So its
//     answers are never saved (noCache in SOURCES): every search asks it fresh.
//   - Each key may make 10,000 requests a month; going over blocks the key
//     until the 1st of the next month. So we count our own requests (see
//     "Counting National Archives requests" below) and stop a little early.
// The terms also ask sites to show a notice that the site uses the API but
// isn't endorsed by NARA; it is in the page footer and on the About page.

const NARA_KEY = process.env.NARA_API_KEY;
const NARA_SEARCH_URL = "https://catalog.archives.gov/api/v2/records/search";
// Only the parts of each record we use, so answers download faster.
const NARA_FIELDS = [
  "naId", "title", "levelOfDescription", "generalRecordsTypes", "productionDates",
  "coverageStartDate", "coverageEndDate", "inclusiveStartDate", "inclusiveEndDate",
  "ancestors", "digitalObjects.objectUrl", "digitalObjects.objectType",
  "scopeAndContentNote", "useRestriction", "subjects", "dataControlGroup",
  "microformPublications.title",
].join(",");

// The Archives' "type of materials" names -> our type labels. Its textual
// records are mostly unpublished government files (letters, reports,
// petitions, case files), so they get their own label, "Document".
const NARA_TYPES = {
  "textual records": "Document",
  "photographs and other graphic materials": "Image",
  "moving images": "Film/Video",
  "sound recordings": "Audio",
  "maps and charts": "Map",
  "architectural and engineering drawings": "Drawing",
  "data files": "Data",
  "artifacts": "Object",
};

// A small preview picture. The Archives' images are full scans (often several
// megabytes), so we ask its IIIF picture service (the same standard the
// Library of Congress uses) for a copy at most 300 pixels wide or tall.
const NARA_MEDIA_URL = "https://catalog.archives.gov/medialz/";
function naraThumbnail(objects) {
  const image = (objects || []).find(
    (o) => o && /^image/i.test(o.objectType || "") && typeof o.objectUrl === "string" && o.objectUrl.startsWith(NARA_MEDIA_URL)
  );
  if (!image) return null;
  let file = image.objectUrl.slice(NARA_MEDIA_URL.length);
  try { file = decodeURIComponent(file); } catch { return null; }
  return `https://catalog.archives.gov/iiif/3/${encodeURIComponent("lz/" + file)}/full/!300,300/0/default.jpg`;
}

// What the Archives says about using the record, in plain words.
function naraRights(r) {
  const use = r.useRestriction || {};
  if (!use.status) return null;
  if (/^unrestricted$/i.test(use.status)) return "No known restrictions on use (National Archives).";
  const kinds = textList(use.specificUseRestrictions);
  return [`Use restrictions: ${use.status}${kinds.length ? ` (${kinds.join(", ")})` : ""}.`, use.note].filter(Boolean).join(" ");
}

// The series a record belongs to, and its record group, which is how the
// Archives files (and historians cite) its records:
// "Photographs Used in Publications, Record Group 208".
function naraCollection(r) {
  const ancestors = r.ancestors || [];
  const series = ancestors.find((a) => a.levelOfDescription === "series");
  const group = ancestors.find((a) => a.levelOfDescription === "recordGroup" && a.recordGroupNumber);
  const parts = [];
  if (series && series.title) parts.push(series.title);
  if (group) parts.push(`Record Group ${group.recordGroupNumber}`);
  return parts.join(", ") || null;
}

// The office that holds the record. Presidential libraries and regional
// archives are part of the National Archives, so their names get it in front:
// "William J. Clinton Library" -> "National Archives, William J. Clinton Library".
function naraInstitution(r) {
  const unit = r.dataControlGroup && r.dataControlGroup.groupName;
  if (!unit) return "National Archives";
  return /national archives/i.test(unit) ? unit : `National Archives, ${unit}`;
}

// The name of the series a record is filed in ("Investigative Records
// Relating to Mexican Neutrality Violations"), or failing that the collection.
function naraSeriesName(r) {
  const ancestors = r.ancestors || [];
  const series = ancestors.find((a) => a.levelOfDescription === "series" && a.title);
  if (series) return { name: series.title, isSeries: true };
  const collection = ancestors.find((a) => a.levelOfDescription === "collection" && a.title);
  return collection ? { name: collection.title, isSeries: false } : null;
}

function cleanNaraItem(r) {
  const subjects = (r.subjects || []).filter((s) => s && typeof s.heading === "string");
  const places = subjects.filter((s) => s.authorityType === "geographicPlaceName").map((s) => s.heading);
  const rights = naraRights(r);
  const { date, dateNote } = naraDate(r);
  const naId = Number(r.naId);
  const title = tidyTitle(typeof r.title === "string" ? r.title : null) || "Untitled";
  // A folder ("file unit") with many scanned pages inside.
  const pages = (r.digitalObjects || []).length;
  const isFolder = r.levelOfDescription === "fileUnit" && pages > 1;
  // A title that is only a file code says nothing, so the card also names
  // the series the folder belongs to.
  const where = looksLikeFileCode(title) ? naraSeriesName(r) : null;
  return {
    title,
    fromLine: where ? `${where.isSeries ? "From the series" : "From"}: ${where.name}` : null,
    isFolder,
    folderLabel: isFolder ? folderLabel(pages) : null,
    date: tidyDate(date),
    dateNote: dateNote || null,
    type: typeLabel(r.generalRecordsTypes, NARA_TYPES),
    institution: naraInstitution(r),
    country: [UNITED_STATES],
    thumbnail: naraThumbnail(r.digitalObjects),
    rights,
    rightsIsLink: false,
    link: Number.isInteger(naId) && naId > 0 ? `https://catalog.archives.gov/id/${naId}` : null,
    source: "National Archives",
    // Used to rank results (relevance.js) and shown in the details panel.
    subjects: subjects.filter((s) => s.authorityType !== "geographicPlaceName").map((s) => s.heading),
    description: typeof r.scopeAndContentNote === "string" ? r.scopeAndContentNote : "",
    formats: textList(r.generalRecordsTypes),
    creator: "",
    languages: [],
    // The Archives names the office that collected a series, not who made
    // each record (a 1913 photo filed by a 1940s agency), so no creator is shown.
    creators: [],
    citationCreators: [],
    places: [...new Set(places)].slice(0, 2),
    collection: naraCollection(r),
  };
}

// ---------- Counting National Archives requests ----------
// The key allows 10,000 requests a month (counted by the Archives, which
// resets on the 1st, so we use Washington, D.C. time). We stop at 9,500 to
// leave room for mistakes, and at 1,000 in one day, so one busy (or
// misbehaving) day can't use up the whole month. The count is kept in
// nara-usage.json, so restarting the server doesn't forget it.
// To change the numbers, set NARA_MONTHLY_LIMIT / NARA_DAILY_LIMIT.
const NARA_MONTHLY_LIMIT = Number(process.env.NARA_MONTHLY_LIMIT) || 9500;
const NARA_DAILY_LIMIT = Number(process.env.NARA_DAILY_LIMIT) || 1000;
// On a host, set NARA_USAGE_FILE to a file on a permanent disk (for example
// /var/data/nara-usage.json on Render), since hosts erase the app's own folder
// on every restart or new version, which would reset the count.
const NARA_USAGE_FILE = process.env.NARA_USAGE_FILE || path.join(__dirname, "nara-usage.json");

function washingtonDate() {
  // "2026-11-24" in Washington, D.C. (en-CA writes dates as year-month-day)
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function readNaraUsage() {
  try {
    const saved = JSON.parse(fs.readFileSync(NARA_USAGE_FILE, "utf8"));
    if (saved && typeof saved.month === "string" && Number.isInteger(saved.monthCount)) return saved;
  } catch {
    // No file yet (or a damaged one): start counting from zero.
  }
  return { month: "", monthCount: 0, day: "", dayCount: 0 };
}
const naraUsage = readNaraUsage();

// Count one request, or say why there's no room for it ("month", "day").
function useNaraRequest() {
  const today = washingtonDate();
  const month = today.slice(0, 7);
  if (naraUsage.month !== month) Object.assign(naraUsage, { month, monthCount: 0 });
  if (naraUsage.day !== today) Object.assign(naraUsage, { day: today, dayCount: 0 });
  if (naraUsage.monthCount >= NARA_MONTHLY_LIMIT) return "month";
  if (naraUsage.dayCount >= NARA_DAILY_LIMIT) return "day";
  naraUsage.monthCount++;
  naraUsage.dayCount++;
  try {
    fs.writeFileSync(NARA_USAGE_FILE, JSON.stringify(naraUsage));
  } catch (err) {
    console.warn(`Couldn't save the National Archives request count: ${err.message}`);
  }
  return null;
}

async function naraRequest(params) {
  const full = useNaraRequest();
  if (full) {
    console.warn(`National Archives requests: this ${full}'s limit is used up (${naraUsage.monthCount} this month, ${naraUsage.dayCount} today).`);
    throw friendlyError(
      full === "month"
        ? "The National Archives is left out of searches until the 1st of next month: the site has used this month's share of requests its key allows."
        : "The National Archives is left out of searches for the rest of today: the site has used today's share of the requests its key allows."
    );
  }
  const url = addressWith(NARA_SEARCH_URL, params);
  return withTimeLimit(TIMEOUT_MS, async (signal) => {
    const response = await fetch(url, {
      headers: { "x-api-key": NARA_KEY, "Content-Type": "application/json", "User-Agent": USER_AGENT },
      signal,
    });
    if (response.status === 401 || response.status === 403) {
      throw friendlyError("The National Archives rejected the API key. Check NARA_API_KEY in your .env file.");
    }
    if (response.status === 429) {
      throw friendlyError("The National Archives isn't accepting more searches from this site right now. Try again later to include its results.");
    }
    if (!response.ok) {
      console.error(`The National Archives answered with status ${response.status}`);
      throw couldNotComplete("the National Archives");
    }
    return readJson(response, "the National Archives");
  });
}

async function searchNara(query, range) {
  const data = await naraRequest({
    q: query,
    availableOnline: "true", // only records with scans, photos or recordings you can see online
    limit: RESULTS_PER_SOURCE,
    sourceIncludes: NARA_FIELDS,
    // The Archives' own date filter. It also checks the dates of the series a
    // record belongs to, which is how most of its folders are dated.
    startDate: range.from ? String(range.from) : null,
    endDate: range.to ? String(range.to) : null,
  });
  // The answer comes wrapped: { body: { hits: { total, hits: [...] } }, ... }
  const hits = ((data && data.body) || data || {}).hits || {};
  const records = (hits.hits || []).map((hit) => hit && hit._source && hit._source.record);
  // The Archives has already filtered by date; this double-checks.
  const { inRange, undatedItems } = sortByYears(cleanAll("National Archives", records, cleanNaraItem), range);

  return {
    total: (hits.total && hits.total.value) || 0,
    results: inRange,
    undated: undatedItems.length,
    undatedResults: keepUndated(undatedItems),
  };
}

// ---------- Searching everything and merging ----------

// siteSearch: the archive's own search page, used for "see all similar items" links.
// inSentence: how the name reads mid-sentence ("Results from the Library of Congress ...").
const SOURCES = [
  { name: "DPLA", inSentence: "DPLA", search: searchDpla, siteSearch: "https://dp.la/search?q=" },
  // retryOnce: after a failure that is often temporary, try once more in the
  // background (see trackSearch). Only loc.gov needs this.
  // slow: the first list doesn't wait for this archive (see searchAll).
  { name: "Library of Congress", inSentence: "the Library of Congress", search: searchLoc, siteSearch: "https://www.loc.gov/search/?q=", retryOnce: true, slow: true },
  // partOf: not an archive of its own but a slower part of one. An ordinary
  // search never asks it (see handleNewspaperSearch); once someone has asked,
  // its saved answer joins the Library's list.
  {
    name: "Library of Congress books and newspapers", inSentence: "the Library of Congress's books and newspapers",
    search: searchLocSlow, siteSearch: "https://www.loc.gov/search/?q=", partOf: "Library of Congress",
  },
  { name: "Europeana", inSentence: "Europeana", search: searchEuropeana, siteSearch: "https://www.europeana.eu/en/search?query=" },
  // noCache: its terms don't allow saving its answers, so it is asked fresh every time.
  { name: "National Archives", inSentence: "the National Archives", search: searchNara, siteSearch: "https://catalog.archives.gov/search?q=", noCache: true },
].filter((source) => {
  // Europeana and the National Archives are optional: without a key, the site
  // still works with the others.
  const optionalKeys = { "Europeana": EUROPEANA_KEY, "National Archives": NARA_KEY };
  if (source.name in optionalKeys) {
    const key = optionalKeys[source.name];
    if (!key || key.startsWith("paste-")) {
      console.warn(`No ${source.name} key in .env, so ${source.inSentence} is left out of searches.`);
      return false;
    }
  }
  return true;
});

// Group near-duplicates. Results from the same institution become one card when:
//   - they have the same title, ignoring brackets, punctuation, capitals,
//     numbers and dates. Examples:
//       13 frames titled "[Image from LOOK - Job 70-5607 titled Black Panthers]"
//       44 monthly logs titled "Volador (SS-490) - July 1968", "... - June 1966", ...
//   - or they are the same type and share the exact same day-level date, like
//     "1913-02-09–1913-02-19". One museum's photos from a single trip often
//     have titles that are shuffled keyword lists ("soldater, revolution,
//     kanoner, fotografi" / "revolution, interiör, fotografi"), so their
//     titles never match, but their date does.
// And results from the same archive become one card, even from different
// institutions, when they look like copies of the same book (see
// isSameWork): Europeana had the 1820-21 "Memoirs of the Mexican Revolution"
// from two libraries as three separate cards.
// Each group shows as one card with "+ N similar items".

// Month names are removed only next to a number ("May 1967", "3 March",
// "Sept 5"), so words like "may", "march" or "dec" elsewhere in a title stay.
const MONTH_NAMES =
  "january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec";
const MONTHS = new RegExp(`\\b(?:${MONTH_NAMES})\\b(?= \\d)|(?<=\\d )\\b(?:${MONTH_NAMES})\\b`, "g");

function groupingTitle(title) {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ") // punctuation and brackets -> one space
    .replace(MONTHS, " ")
    .replace(/(^| )\p{N}+(?= |$)/gu, " ") // standalone numbers (dates, issue and frame numbers); "13th" stays
    .replace(/\s+/g, " ")
    .trim();
}

// Is this date more exact than a year? "1913-02-09", "1967-05",
// "1913-02-09–1913-02-19" or "May 3, 1967" are; "1970", "1934–1935" and
// "ca. 1920" are not. Many different photos share a year, so only
// day- or month-level dates are used for grouping.
function hasDayOrMonth(date) {
  if (typeof date !== "string") return false;
  const isoDay = /\b\d{4}-\d{2}(-\d{2})?\b/; // 1913-02 or 1913-02-09
  const slashDay = /\b\d{4}\/\d{2}\/\d{2}\b/; // 1969/06/16
  const monthName = new RegExp(`\\b(?:${MONTH_NAMES})\\b`, "i"); // May 3, 1967
  return isoDay.test(date) || slashDay.test(date) || monthName.test(date);
}

// The ways an item can match a group (see above). Titles with nothing left
// after removing numbers and dates ("1913", "[12-3]") get no title key, so
// they are never grouped by title.
function groupingKeys(item) {
  const keys = [];
  const title = groupingTitle(item.title);
  // Folders titled only by a file code ("232-101 THRU 232-139") also need the
  // same series, or unrelated ones would be grouped together.
  if (title) keys.push(`title|${title}|${item.institution}|${item.fromLine || ""}`);
  // Different newspapers printed on the same day are different sources, so
  // newspapers are only grouped by title (their pages share one).
  if (hasDayOrMonth(item.date) && item.type !== "Newspaper") {
    keys.push(`date|${item.date}|${item.type}|${item.institution}`);
  }
  return keys;
}

// Copies of the same book or text, possibly held by different institutions
// (the same edition scanned by two libraries). Two results count as copies when:
//   - both are books or texts (or have no type): photos with the same caption
//     and newspapers with the same name are different items, and are only
//     grouped by the rules above;
//   - their titles start with the same words: the first WORK_TITLE_WORDS,
//     or all of the shorter title if it has 5 to 7 words. Catalogs shorten
//     long titles differently ("Memoirs Of The Mexican Revolution ..." /
//     "Memoirs of the Mexican Revolution : including a narrative of ..."), so
//     the whole titles can't be compared. 8 words, not 5, keeps letters apart:
//     "Benjamin Y. Mellor, San Francisco, California, to Samuel Mellor" and
//     "... to his father Samuel Mellor" are two different letters;
//   - both have readable years, and those are at most 1 year apart (a book
//     printed over 1820-21), so different editions stay apart;
//   - if the titles aren't identical, neither may contain a year or a volume
//     or issue number. Numbers are dropped when titles are compared, so
//     without this "Annual report of the commissioner ... 1912" and "... 1913"
//     (different documents a year apart) would become one card.
const WORK_TITLE_WORDS = 8;
const WORK_TITLE_MIN_WORDS = 5;
const WORK_TYPES = new Set(["Text", "Book", null, undefined]);
const YEAR_OR_VOLUME = /(?<!\d)(1\d{3}|20\d{2})(?!\d)|\b(v|vol|volume|tomo|t|no|num|number|pt|part|parte)\.?\s*\d+/i;

function isSameWork(a, b) {
  if (!WORK_TYPES.has(a.type) || !WORK_TYPES.has(b.type)) return false;
  const sameTitle = a.title.trim().toLowerCase() === b.title.trim().toLowerCase();
  if (!sameTitle && (YEAR_OR_VOLUME.test(a.title) || YEAR_OR_VOLUME.test(b.title))) return false;
  const wordsA = groupingTitle(a.title).split(" ");
  const wordsB = groupingTitle(b.title).split(" ");
  const compared = Math.min(WORK_TITLE_WORDS, wordsA.length, wordsB.length);
  if (compared < WORK_TITLE_MIN_WORDS) return false;
  if (wordsA.slice(0, compared).join(" ") !== wordsB.slice(0, compared).join(" ")) return false;
  const yearsA = yearRange(a.date);
  const yearsB = yearRange(b.date);
  if (!yearsA || !yearsB) return false;
  return Math.abs(yearsA.start - yearsB.start) <= 1 && Math.abs(yearsA.end - yearsB.end) <= 1;
}

function groupSimilar(results, source, query) {
  const groups = []; // in order of their best card
  const groupByKey = new Map();
  for (const item of results) {
    const keys = groupingKeys(item);
    // Compared with each group's first card only, so a chain of copies
    // can't drift (1820, 1821, 1822, ...) into one group.
    const match = keys.map((key) => groupByKey.get(key)).find(Boolean) ||
      groups.find((group) => isSameWork(group, item));
    if (match) {
      match.similarCount += 1;
      for (const key of keys) if (!groupByKey.has(key)) groupByKey.set(key, match);
      continue;
    }
    // The archive's highest-ranked item stands in for the group.
    const group = {
      ...item,
      similarCount: 0,
      // Search the archive for the user's words plus the title minus dates/numbers,
      // so the link finds the whole group (e.g. the newspaper's matching issues).
      similarLink: source.siteSearch + encodeURIComponent(`${query} ${groupingTitle(item.title)}`),
    };
    groups.push(group);
    for (const key of keys) groupByKey.set(key, group);
  }
  return groups;
}

// Ask one archive, using the cache when we can.
// If the same search is already underway, wait for that one instead.
async function searchOneSource(source, query, range) {
  const key = searchKey(source, query, range);
  return fromCache(key) || inFlight.get(key) || startSearch(source, key, query, range);
}

// The plain-English problem shown when an archive's results are missing.
// It promises only what the site really does: the page keeps checking for a
// late archive and shows a button if its results arrive (index.html).
function problemMessage(source, reason) {
  if (reason && reason.isFirstList) {
    return `${capitalize(source.inSentence)} is still searching, which can take up to a minute. ` +
      "A button will appear here when its results are ready.";
  }
  if (reason && reason.stillComing) {
    const trying = source.retryOnce ? "will keep trying" : "is still waiting for them";
    return `${capitalize(source.inSentence)} is taking longer than usual, so this list doesn't include its results yet. ` +
      `The site ${trying} in the background, and a button will appear here if they arrive.`;
  }
  if (reason && reason.name === "TimeoutError") {
    return `${capitalize(source.inSentence)} took too long to answer. Searching again later may include its results.`;
  }
  if (reason && reason.friendly) return reason.message;
  return couldNotComplete(source.inSentence).message; // e.g. no internet connection
}

// Take turns: DPLA #1, LoC #1, Europeana #1, DPLA #2, LoC #2, ...
function takeTurns(lists) {
  const merged = [];
  const longest = Math.max(0, ...lists.map((list) => list.length));
  for (let i = 0; i < longest; i++) {
    for (const list of lists) {
      if (list[i]) merged.push(list[i]);
    }
  }
  return merged;
}

// DPLA also gathers records from the National Archives, so one record can
// arrive twice: from the National Archives itself and through DPLA (both link
// to catalog.archives.gov/id/<number>). Keep the National Archives' own copy,
// which has more details (series, record group, dates), and drop the other.
const NARA_RECORD_LINK = /^https?:\/\/catalog\.archives\.gov\/id\/(\d+)/i;
function naraIdOf(link) {
  const match = typeof link === "string" && link.match(NARA_RECORD_LINK);
  return match ? match[1] : null;
}
function removeNaraCopies(scoredLists) {
  const isNara = (list) => list.source.name === "National Archives";
  const naraIds = new Set(
    scoredLists.filter(isNara).flatMap((list) => list.items.map((item) => naraIdOf(item.link))).filter(Boolean)
  );
  if (naraIds.size === 0) return;
  for (const list of scoredLists) {
    if (!isNara(list)) list.items = list.items.filter((item) => !naraIds.has(naraIdOf(item.link)));
  }
}

// Ask every archive at the same time, and return the whole list.
// request: { query, range, includeUndated }, from readSearchRequest.
// sendFirstList (optional): called with a first list while a slow archive is
// still working. Without it, there is only the whole list.
// Each archive is asked only once: both lists are made from the same answers.
async function searchAll(request, sendFirstList) {
  // How results are scored (see relevance.js). Read first, so a problem with
  // the words shows up before any archive is asked.
  const search = relevance.readSearch(request.query);
  const startedAt = Date.now();
  const archives = SOURCES.filter((s) => !s.partOf);
  const arrived = new Map(); // archive -> its answer or failure, once it arrives
  const work = new Map(archives.map((s) => [s, searchOneSource(s, request.query, request.range).then(
    (value) => { arrived.set(s, { status: "fulfilled", value }); },
    (reason) => { arrived.set(s, { status: "rejected", reason }); } // the other archives carry on
  )]));
  const everyArchive = Promise.all(work.values());
  const quickArchives = Promise.all(archives.filter((s) => !s.slow).map((s) => work.get(s)));
  // Wait until `ms` after the start of this search, or less if `promise` is done sooner.
  const waitUntil = (ms, promise) => waitAtMost(startedAt + ms - Date.now(), promise);

  let firstList = null;
  if (sendFirstList) {
    // If the first look finds nothing to show, look once more when all the quick ones are done.
    for (const ms of [FIRST_LIST_MS, USER_WAIT_MS]) {
      await waitUntil(ms, quickArchives);
      if (arrived.size === archives.length) break; // the whole list is ready
      const list = makeList(request, search, archives, arrived, true);
      if (list.results.length === 0) continue;
      firstList = list;
      sendFirstList(firstList);
      break;
    }
  }
  await waitUntil(firstList ? WHOLE_LIST_MS : USER_WAIT_MS, everyArchive);
  return makeList(request, search, archives, arrived, false);
}

// Turn the answers that have arrived into one ranked list for the page.
// search: how to score results. archives: the ones asked. arrived: their answers so far.
// range: { from, to } years; either can be null (no limit on that end).
// includeUndated: with a date range, also show results that have no readable date.
function makeList({ query, range, includeUndated }, search, archives, arrived, isFirstList) {
  const notYet = { status: "rejected", reason: { stillComing: true, isFirstList, message: "still searching (it continues in the background)" } };
  const archiveAnswers = archives.map((s) => arrived.get(s) || notYet);
  const answerOf = new Map(archives.map((s, i) => [s, archiveAnswers[i]]));
  // The slower parts (partOf) are never asked here. A saved answer, from
  // someone who asked for it with the button, is included.
  for (const part of SOURCES.filter((s) => s.partOf)) {
    const saved = fromCache(searchKey(part, query, range));
    if (saved) answerOf.set(part, { status: "fulfilled", value: saved });
  }
  const booksAndNewspapers = SOURCES.some((s) => s.partOf && answerOf.has(s));
  // "newspapers" or "books" when one of those two searches failed, so only the other is here.
  const booksMissing = SOURCES.flatMap((s) => (s.partOf && answerOf.get(s)?.value.missing) || []).join(" and ") || null;
  const answers = SOURCES.map((s) => answerOf.get(s)); // undefined: a part not asked

  const counts = {};
  const problems = []; // every missing archive's message, including the late ones
  const stillComing = []; // archives still working in the background: { source, message }
  const notes = [];
  const scoredLists = []; // one list per archive that answered
  let undated = 0; // results without a readable date that the archives found
  let undatedShown = 0; // ... and how many of them are included (undated=1)

  // Score every result. Copies are made, so the cached answers stay untouched.
  answers.forEach((answer, i) => {
    if (!answer) return;
    const name = SOURCES[i].name;
    if (answer.status === "fulfilled") {
      // A slower part (partOf) counts as its archive, and its results join
      // that archive's list, so the archive doesn't get a second share.
      const archive = SOURCES.find((s) => s.name === SOURCES[i].partOf) || SOURCES[i];
      // Not the part's count: every newspaper page with the words counts
      // there (often hundreds of thousands), which would swamp the number.
      // Only the number of results it returned is added to its archive's count.
      if (!SOURCES[i].partOf) counts[archive.name] = answer.value.total;
      else if (counts[archive.name] !== undefined) counts[archive.name] += answer.value.results.length;
      undated += answer.value.undated || 0;
      notes.push(...(answer.value.notes || []));
      let results = answer.value.results;
      if (includeUndated && answer.value.undatedResults) {
        results = [...results, ...answer.value.undatedResults]; // after the dated ones
        undatedShown += answer.value.undatedResults.length;
      }
      const items = results.map((item, position) => ({
        ...item,
        ...relevance.scoreResult(item, search, position, results.length),
      }));
      const archiveList = scoredLists.find((list) => list.source === archive);
      if (archiveList) archiveList.items.push(...items);
      else scoredLists.push({ source: archive, items });
    } else {
      const reason = answer.reason || {};
      if (!isFirstList) console.error(`${name}: ${reason.message}`);
      const message = problemMessage(SOURCES[i], answer.reason);
      problems.push(message);
      if (reason.stillComing) stillComing.push({ source: name, message });
    }
  });

  if (includeUndated && undatedShown > 0) {
    const some = undatedShown < undated ? `${undatedShown.toLocaleString()} of the ${undated.toLocaleString()}` : undatedShown.toLocaleString();
    notes.push(`${some} result${undated === 1 ? "" : "s"} without a readable or precise date ${undatedShown === 1 ? "is" : "are"} included.`);
  } else if (undated > 0) {
    notes.push(`${undated.toLocaleString()} result${undated === 1 ? "" : "s"} without a readable or precise date ${undated === 1 ? "was" : "were"} left out.`);
  }

  removeNaraCopies(scoredLists);

  // Lower results dated far from the topic's core period (worked out across
  // all archives together), then sort each archive's list by score.
  const period = relevance.applyPeriod(scoredLists.flatMap((list) => list.items), range, search.years);
  // Group near-duplicates AFTER sorting, so each group is led by its best card.
  const lists = scoredLists.map((list) =>
    groupSimilar(relevance.sortByScore(list.items), list.source, query)
  );
  const results = relevance.mergeFairly(lists, takeTurns).map((item) => ({
    ...item,
    score: Math.round(item.score * 10) / 10, // shown only by the test script
    years: yearRange(item.date), // { start, end } or null; the page uses it for the decade chart
    // The details panel shows the start of the description; ranking (above)
    // already used the full text.
    description: item.description && item.description.length > 700
      ? item.description.slice(0, 700).replace(/\s+\S*$/, "") + "…"
      : item.description,
    pageFile: undefined, // these two are only for this server, so they aren't sent
    pageMatch: undefined,
  }));
  // lostConnection: every archive failed because the site couldn't reach the internet.
  const lostConnection = archiveAnswers.every((answer) => answer.status === "rejected" && isConnectionError(answer.reason));
  // Every archive failed outright (none still working in the background).
  const allFailed = archiveAnswers.every((answer) => answer.status === "rejected" && !answer.reason?.stillComing);
  // sources: every archive that was asked, so the page can name them.
  // stillComing: the archives the page should keep checking on.
  // booksAndNewspapers: whether the Library's books and newspapers are in
  // this list (if not, the page offers a button to search them).
  // booksMissing: which of the two didn't come through, if one didn't.
  // suggestions: other words for this search, offered but not searched.
  return {
    results, counts, problems, stillComing, notes, period, lostConnection, allFailed, booksAndNewspapers, booksMissing,
    sources: archives.map((s) => s.name), suggestions: suggest(query, range),
  };
}

// Read a "From"/"To" year from the page. Blank means no limit.
function readYear(text) {
  if (!text) return { year: null };
  const year = Number(text);
  if (!Number.isInteger(year) || year < 1000 || year > 2100) {
    return { error: "Years should be four digits, like 1965." };
  }
  return { year };
}

const MAX_QUERY_LENGTH = 300; // plenty for a pasted title; anything longer isn't a real search

// The search settings from a web address (/api/search and /api/search-status
// read them the same way, so the progress line matches the search).
// Returns { query, range, includeUndated } or { error }.
function readSearchRequest(url) {
  const query = (url.searchParams.get("q") || "").trim().replace(/\s+/g, " ");
  if (!query) return { error: "Type something to search for." };
  if (query.length > MAX_QUERY_LENGTH) {
    return { error: `That search is too long. Please use ${MAX_QUERY_LENGTH} characters or fewer.` };
  }

  const from = readYear(url.searchParams.get("from"));
  const to = readYear(url.searchParams.get("to"));
  if (from.error || to.error) return { error: from.error || to.error };
  if (from.year && to.year && from.year > to.year) {
    return { error: "The \"From\" year is after the \"To\" year." };
  }
  return {
    query,
    range: { from: from.year, to: to.year },
    includeUndated: url.searchParams.get("undated") === "1",
  };
}

// ---------- A fair share for every visitor ----------
// Each visitor (by internet address) may run this many NEW searches in this
// many minutes. It stops one person or program from using up the archives'
// patience for everyone. Kept in memory, so it resets when the server restarts.
//
// Only searches that actually send a request to an archive count. Repeats
// answered from the cache, searches that join one already underway, progress
// checks and the "add them" button cost the archives nothing, so they're free.
// The books-and-newspapers button counts like a search when it really asks
// the Library.
//
// Why 120: a whole class on one campus network shares one internet address.
// 30 students each trying about 4 new searches in 10 minutes is 120. One
// person typing new searches by hand rarely runs more than one every
// 20 seconds (30 in 10 minutes), so this still stops a runaway program long
// before it bothers the archives. loc.gov is also protected separately: at
// most 15 requests a minute, a second apart, and a pause after a 429.
const SEARCH_LIMIT = 120;
const SEARCH_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const recentSearches = new Map(); // visitor address -> times (ms) of their recent searches

// The visitor's internet address. On a hosting service, every request seems
// to come from the host's own "proxy" machine; set TRUST_PROXY=1 there, and
// the visitor's address is read from the notes the proxies add.
//   - CF-Connecting-IP: Render's traffic passes through Cloudflare, which writes
//     the visitor's address here and replaces anything a visitor put there.
//   - Without it, the last entry of X-Forwarded-For. Visitors can't fake that
//     one, but with more than one proxy it can be a proxy's own address, and
//     then many visitors would share one limit.
let proxyNoted = false;
function visitorAddress(req) {
  if (process.env.TRUST_PROXY === "1") {
    const fromCloudflare = String(req.headers["cf-connecting-ip"] || "").trim();
    if (!proxyNoted) {
      proxyNoted = true; // once, for whoever runs the site; no addresses
      console.log(`Visitors' addresses come from ${fromCloudflare ? "CF-Connecting-IP" : "X-Forwarded-For"}.`);
    }
    if (fromCloudflare) return fromCloudflare;
    const forwarded = String(req.headers["x-forwarded-for"] || "").split(",").map((a) => a.trim()).filter(Boolean);
    if (forwarded.length) return forwarded[forwarded.length - 1];
  }
  return req.socket.remoteAddress || "unknown";
}

// Counts this search, unless the visitor is already over the limit.
// Returns true when they are over it.
function overSearchLimit(address) {
  const now = Date.now();
  const times = (recentSearches.get(address) || []).filter((t) => now - t < SEARCH_LIMIT_WINDOW_MS);
  const over = times.length >= SEARCH_LIMIT;
  if (!over) times.push(now);
  recentSearches.set(address, times);
  return over;
}

// Will this search send a request to at least one archive? Not if every
// archive's answer is saved in the cache, or already on its way for someone
// else (then this search simply waits for that answer).
// The National Archives is asked every time (its answers can't be saved), so
// it isn't counted here; its own daily and monthly limits protect its key
// (see "Counting National Archives requests").
function reachesAnArchive(request) {
  // The slower parts (partOf) aren't counted: an ordinary search never asks them.
  return SOURCES.filter((source) => !source.noCache && !source.partOf).some((source) => {
    const key = searchKey(source, request.query, request.range);
    return !fromCache(key) && !inFlight.has(key);
  });
}

// Now and then, forget visitors who haven't searched lately, so the list
// doesn't keep growing. (unref: this timer alone doesn't keep the server running.)
setInterval(() => {
  const now = Date.now();
  for (const [address, times] of recentSearches) {
    if (!times.some((t) => now - t < SEARCH_LIMIT_WINDOW_MS)) recentSearches.delete(address);
  }
}, SEARCH_LIMIT_WINDOW_MS).unref();

// ---------- Files in public/ ----------

const PUBLIC_DIR = path.join(__dirname, "public");
// Only these kinds of files are shown, each labeled so browsers read it correctly.
const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
};

// The file in public/ that a web address asks for, or null if it isn't one
// we'd show. Addresses like "/../.env" try to reach files outside public/;
// those (and hidden files like .DS_Store) are refused.
function publicFilePath(pathname) {
  let name;
  try {
    name = decodeURIComponent(pathname === "/" ? "/index.html" : pathname);
  } catch {
    return null; // a garbled address
  }
  if (name.includes("\0")) return null;
  const file = path.resolve(PUBLIC_DIR, "." + name);
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return null;
  if (path.basename(file).startsWith(".")) return null;
  if (!CONTENT_TYPES[path.extname(file).toLowerCase()]) return null;
  return file;
}

// Each file is sent with a fingerprint of its contents (an "ETag"). A browser
// may keep its copy, but must show us the fingerprint before using it again.
// If the file is still the same, we answer 304, "not changed", without sending
// it, so a new version of the site still shows at once.
async function sendPublicFile(req, res, pathname) {
  const file = publicFilePath(pathname);
  if (file) {
    try {
      const body = await fs.promises.readFile(file);
      const fingerprint = `"${crypto.createHash("sha256").update(body).digest("base64url").slice(0, 20)}"`;
      // Fonts never change, so browsers may keep them for a year without asking.
      res.setHeader("Cache-Control", file.endsWith(".woff2") ? "public, max-age=31536000, immutable" : "no-cache");
      res.setHeader("ETag", `W/${fingerprint}`); // W/: the host may compress the file on its way
      if (String(req.headers["if-none-match"] || "").includes(fingerprint)) {
        res.writeHead(304);
        return res.end();
      }
      res.writeHead(200, { "Content-Type": CONTENT_TYPES[path.extname(file).toLowerCase()] });
      return res.end(body);
    } catch {
      // No such file (or it's a folder): fall through to "not found".
    }
  }
  return sendNotFound(res);
}

// Our "page not found" page, or plain text if it's missing.
async function sendNotFound(res) {
  try {
    const page = await fs.promises.readFile(path.join(PUBLIC_DIR, "404.html"));
    res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
    res.end(page);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
}

// ---------- The web server itself ----------

// Sent with every answer. They tell browsers to run only our own page's code
// and to load things only from this site, except images (thumbnails come
// from many archives' servers); not to let other sites show our page inside
// theirs; not to guess file types; and, when a visitor follows a link to an
// archive, to tell it only which site they came from, not their search words.
const SECURITY_HEADERS = {
  "Content-Security-Policy": [
    "default-src 'self'",
    "img-src * data:",
    "script-src 'self' 'unsafe-inline'", // our page's code is written inside index.html
    "style-src 'self' 'unsafe-inline'",
    "connect-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; "),
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

function sendJson(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

// The page asking for search results
async function handleSearch(req, res, url) {
  const request = readSearchRequest(url);
  if (request.error) return sendJson(res, 400, { error: request.error });

  // Only a search that will ask an archive counts toward the limit (see above).
  if (reachesAnArchive(request) && overSearchLimit(visitorAddress(req))) {
    res.setHeader("Retry-After", String(SEARCH_LIMIT_WINDOW_MS / 1000));
    return sendJson(res, 429, {
      error: "You've run a lot of searches in a short time. Please wait a few minutes, then search again.",
    });
  }

  // The page adds early=1 to get a first list from the quick archives while
  // the slow one is still working. The whole answer is then two lines of
  // JSON: the first list, and later the whole list. (Without early=1, or
  // when no archive is slow, it is one ordinary JSON answer.)
  let sendLine = null;
  const sendFirstList = (list) => {
    delete list.allFailed;
    sendLine = startLines(req, res);
    sendLine(list);
  };
  const combined = await searchAll(request, url.searchParams.get("early") === "1" ? sendFirstList : null);
  // Every archive failed outright. (If one is still working in the
  // background, answer normally, so the page can wait for it.)
  if (combined.allFailed) {
    const error = combined.lostConnection ? NO_CONNECTION : combined.problems.join(" ");
    return sendJson(res, 502, { error, sources: combined.sources });
  }
  delete combined.allFailed; // only for the check above
  if (sendLine) return sendLine(combined, true);
  return sendJson(res, 200, combined);
}

// Starts an answer that is sent in parts, one line of JSON at a time.
// Returns the function that sends a line (isLast: and then finishes).
// The host makes ordinary answers smaller itself (compression), but that could
// hold back the first line, so here we do it ourselves and push each line
// out at once ("flush").
function startLines(req, res) {
  res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, no-transform"); // the host should pass it on as it is
  const zip = /\bgzip\b/.test(req.headers["accept-encoding"] || "") ? zlib.createGzip() : null;
  if (zip) {
    res.setHeader("Content-Encoding", "gzip");
    zip.pipe(res);
  }
  res.writeHead(200);
  const out = zip || res;
  return (body, isLast = false) => {
    if (res.destroyed) return; // the visitor has left
    out.write(JSON.stringify(body) + "\n");
    if (isLast) out.end();
    else if (zip) zip.flush();
  };
}

// The page's "Search Library of Congress books and newspapers" button. Starts
// that search and answers straight away; the page then follows it with
// /api/search-status, like any late archive.
function handleNewspaperSearch(req, res, url) {
  const request = readSearchRequest(url);
  if (request.error) return sendJson(res, 400, { error: request.error });
  const source = SOURCES.find((s) => s.partOf);
  const key = searchKey(source, request.query, request.range);
  const saved = fromCache(key);
  const partMissing = Boolean(saved && saved.missing.length); // then only that part is asked for
  if (saved && !partMissing) return sendJson(res, 200, { state: "ready" });
  // Someone else (or an earlier click) may already be waiting for it: share it.
  if (!inFlight.has(key)) {
    // Checked first, so a "busy" answer doesn't count against the visitor.
    if (locIsBusy(partMissing ? saved.missing.length : LOC_SLOW_FORMATS.length)) return sendJson(res, 503, { error: locBusyMessage() });
    if (overSearchLimit(visitorAddress(req))) {
      res.setHeader("Retry-After", String(SEARCH_LIMIT_WINDOW_MS / 1000));
      return sendJson(res, 429, {
        error: "You've run a lot of searches in a short time. Please wait a few minutes, then try again.",
      });
    }
    if (partMissing) {
      trackSearch(source, key, request.query, request.range, source.search(request.query, request.range, saved.parts), false);
    } else {
      startSearch(source, key, request.query, request.range);
    }
  }
  return sendJson(res, 200, { state: "searching" });
}

// The page asking how a search is going, for its progress line. Cheap: it
// only looks at what the server already knows and never asks an archive,
// so it doesn't count toward the search limit.
function handleSearchStatus(res, url) {
  const request = readSearchRequest(url);
  if (request.error) return sendJson(res, 400, { error: request.error });
  const sources = SOURCES.map((source) => ({
    name: source.name,
    ...(source.partOf ? { partOf: source.partOf } : {}), // not shown on the progress line
    ...searchProgress(searchKey(source, request.query, request.range)),
  }));
  return sendJson(res, 200, { sources });
}

async function handleRequest(req, res) {
  // Pages and searches are only ever asked for with GET. (HEAD, "is this page
  // there?", is fine for pages, but would waste the archives' time on a search.)
  const isApi = String(req.url).startsWith("/api/");
  if (req.method !== "GET" && !(req.method === "HEAD" && !isApi)) {
    res.setHeader("Allow", isApi ? "GET" : "GET, HEAD");
    return sendJson(res, 405, { error: "This address only answers ordinary requests (GET)." });
  }
  let url;
  try {
    url = new URL(req.url, "http://localhost");
  } catch {
    return sendNotFound(res); // an address we can't read
  }
  if (url.pathname === "/api/search") return handleSearch(req, res, url);
  if (url.pathname === "/api/search-status") return handleSearchStatus(res, url);
  if (url.pathname === "/api/search-newspapers") return handleNewspaperSearch(req, res, url);
  if (url.pathname.startsWith("/api/")) return sendJson(res, 404, { error: "Not found." });
  return sendPublicFile(req, res, url.pathname); // the search page and other files in public/
}

const server = http.createServer(async (req, res) => {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
  try {
    await handleRequest(req, res);
  } catch (err) {
    // Something we didn't expect: answer politely instead of crashing the site.
    console.error("Unexpected error:", err);
    if (res.headersSent) return res.end();
    if (String(req.url).startsWith("/api/")) {
      return sendJson(res, 500, { error: "Something went wrong on our side. Please try the search again in a moment." });
    }
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Something went wrong on our side. Please try again in a moment.");
  }
});

// A last safety net: a stray error in background work is logged, not allowed
// to stop the whole site.
process.on("unhandledRejection", (reason) => {
  console.error("Unexpected error in background work:", reason);
});

// Stop early with a clear message if the key hasn't been added yet.
if (!DPLA_KEY || DPLA_KEY === "paste-your-key-here") {
  console.error("\nNo DPLA key found. Open the .env file and paste your key after DPLA_API_KEY=\n");
  process.exit(1);
}

// "127.0.0.1" means only your own computer can open the site. A host sets HOST=0.0.0.0.
server.listen(PORT, process.env.HOST || "127.0.0.1", () => {
  console.log(`\nSearch site running. Open http://localhost:${PORT} in your browser.`);
  console.log("Press Control + C here to stop it.\n");
});
