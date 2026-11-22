// server.js — the "middleman" between your web page and the archives.
//
// What it does:
//   1. Shows the search page (public/index.html) when you visit http://localhost:3000
//   2. When the page asks for /api/search?q=something, it searches DPLA, the
//      Library of Congress and Europeana at the same time, tidies up their
//      answers, and merges them into one list.
// The DPLA and Europeana keys stay here on the server; the web page never sees them.

const http = require("http");
const fs = require("fs");
const path = require("path");
const { yearRange, fitsRange } = require("./dates"); // reading years from messy dates
const relevance = require("./relevance"); // the order results are shown in

const PORT = Number(process.env.PORT) || 3000; // a host (or a test copy) can choose another port
const DPLA_KEY = process.env.DPLA_API_KEY; // read from the .env file
const RESULTS_PER_SOURCE = 50; // extra, since near-duplicates get grouped into one card
const TIMEOUT_MS = 30000; // give up on DPLA after 30 seconds (it usually answers in 1-2)
const LOC_TIMEOUT_MS = 45000; // loc.gov can take 30+ seconds for a search it hasn't seen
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
    .map((v) => LANGUAGE_CODES[v] || titleCase(v));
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

// "prints and photographs division" -> "Prints and Photographs Division"
function titleCase(text) {
  const small = ["and", "of", "the", "for", "in", "on"];
  return text
    .split(" ")
    .map((word, i) => (i > 0 && small.includes(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(" ");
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

function fromCache(key) {
  const saved = cache.get(key);
  if (saved && Date.now() - saved.time < CACHE_HOURS * 60 * 60 * 1000) return saved.data;
  cache.delete(key);
  return null;
}

function saveToCache(key, data) {
  if (cache.size >= CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value); // drop the oldest
  cache.set(key, { time: Date.now(), data });
}

// ---------- DPLA ----------

function cleanDplaItem(doc) {
  const src = doc.sourceResource || {};
  const date = first(src.date);
  const rights = first(doc.rights) || first(src.rights) || null;

  return {
    title: first(src.title) || "Untitled",
    date: date ? date.displayDate || date.begin || null : null,
    type: typeLabel(src.type, DPLA_TYPES),
    institution: nameOf(doc.dataProvider) || nameOf(doc.provider),
    thumbnail: safeLink(doc.object),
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
  const unique = lists.map((list) =>
    list.filter((item) => {
      const key = item.link || item.title;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
  );
  return takeTurns(unique);
}

// One request to DPLA. "params" are the search settings; empty ones are skipped.
async function dplaRequest(params) {
  const url = new URL("https://api.dp.la/v2/items");
  for (const [name, value] of Object.entries(params)) {
    if (value != null) url.searchParams.set(name, value);
  }
  url.searchParams.set("api_key", DPLA_KEY);

  return withTimeLimit(TIMEOUT_MS, async (signal) => {
    const response = await fetch(url, { signal });
    if (response.status === 401 || response.status === 403) {
      throw new Error("DPLA rejected the API key. Check the key in your .env file.");
    }
    if (!response.ok) {
      console.error(`DPLA answered with status ${response.status}`);
      throw new Error("DPLA couldn't complete this search just now. Try again in a minute to include its results.");
    }
    return response.json();
  });
}

// One DPLA search, optionally limited to one type of material.
async function searchDplaOnce(query, type, count) {
  const data = await dplaRequest({ q: query, page_size: count, "sourceResource.type": type });
  return {
    total: data.count || 0,
    results: (data.docs || []).map(cleanDplaItem),
  };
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

  const firstPage = await page(1);
  const totalMatches = firstPage.count || 0;
  const pageCount = Math.min(DPLA_DOWNLOAD_PAGES, Math.ceil(totalMatches / DPLA_PAGE_SIZE));
  const otherPages = await Promise.all(
    Array.from({ length: Math.max(0, pageCount - 1) }, (_, i) => page(i + 2))
  );
  const downloaded = [firstPage, ...otherPages].flatMap((p) => p.docs || []);
  const checkedAll = downloaded.length >= totalMatches;

  // Too many matches to check them all: also use DPLA's own date filter,
  // which reaches beyond the 2,000 for items that do have standardized dates.
  const notes = [];
  let fromDplaFilter = [];
  if (!checkedAll) {
    const filtered = await dplaRequest({
      q: query,
      page_size: DPLA_PAGE_SIZE,
      fields: DPLA_FIELDS,
      "sourceResource.date.after": range.from,
      "sourceResource.date.before": range.to,
    });
    fromDplaFilter = filtered.docs || [];
    notes.push(
      `DPLA has ${totalMatches.toLocaleString()} matches; dates were checked for the top ` +
        `${downloaded.length.toLocaleString()}. Add more search words to narrow it.`
    );
  }

  // Keep each item once, read its date, and sort it into the range or not.
  const seen = new Set();
  const inRange = [];
  let undated = 0;
  for (const raw of [...downloaded, ...fromDplaFilter]) {
    if (seen.has(raw.id)) continue;
    seen.add(raw.id);
    const item = cleanDplaItem(unflatten(raw));
    const verdict = fitsRange(item.date, range);
    if (verdict === null) undated += 1;
    else if (verdict) inRange.push(item);
  }

  // Same mix of material as an ordinary search, picked from the in-range items.
  const ofType = (label, count) => inRange.filter((item) => item.type === label).slice(0, count);
  const results = mixTypes([
    inRange.slice(0, RESULTS_PER_SOURCE),
    ofType("Text", 10),
    ofType("Audio", 5),
    ofType("Film/Video", 5),
  ]);

  return { total: inRange.length, results, undated, notes };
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

// Ask the Library at most once per second, one request at a time.
const LOC_GAP_MS = 1000;
let locLine = Promise.resolve(); // requests wait their turn in this line
let lastLocRequest = 0;

// Waits its turn, then asks the Library and returns its answer (the JSON).
// The time limit starts when our turn comes, and covers reading the answer too.
function politeLocRequest(url) {
  const myTurn = locLine.then(async () => {
    const wait = lastLocRequest + LOC_GAP_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastLocRequest = Date.now();
    return withTimeLimit(LOC_TIMEOUT_MS, async (signal) => {
      const response = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal });
      if (response.status === 429) {
        throw new Error("The Library of Congress is busy right now. Try again in a minute to include its results.");
      }
      if (!response.ok) {
        console.error(`The Library of Congress answered with status ${response.status}`);
        throw new Error("The Library of Congress couldn't complete this search just now. Try again in a minute to include its results.");
      }
      return response.json();
    });
  });
  locLine = myTurn.catch(() => {}); // one failed request shouldn't block the line
  return myTurn;
}

// The Library's "dates" field is the most consistent one: "1908",
// "1951-08-08" for a newspaper issue, or "[1848 TO 1957]" for a range.
// Ranges become "1848–1957".
function cleanLocDate(text) {
  if (typeof text !== "string") return null;
  return text.replace(/[\[\]]/g, "").replace(" TO ", "–").trim() || null;
}

function cleanLocItem(r) {
  const item = r.item || {};
  const division = (r.partof || []).find((p) => typeof p === "string" && p.includes("division"));
  const rights = first(item.rights_advisory) || first(item.rights) || first(r.rights) || null;
  const thumb = safeLink(r.image_url);

  return {
    title: first(r.title) || "Untitled",
    date: cleanLocDate(first(r.dates)) || r.date || null,
    type: typeLabel(r.original_format, LOC_TYPES),
    institution: division ? `Library of Congress, ${titleCase(division)}` : "Library of Congress",
    thumbnail: thumb ? thumb.split("#")[0] : null, // drop the "#h=..&w=.." size note
    rights: rights,
    rightsIsLink: Boolean(safeLink(rights)),
    link: safeLink(r.url) || safeLink(r.id),
    source: "Library of Congress",
    // Used to rank results (relevance.js):
    subjects: textList(r.subject),
    description: textList(r.description).join(" "),
    formats: [...textList(r.original_format), ...textList(r.partof)],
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
  const name = (r.partof || []).find(
    (p) => typeof p === "string" && p.includes("collection") && !p.includes("division")
  );
  return name ? titleCase(name) : null;
}

async function searchLoc(query, range) {
  const url = new URL("https://www.loc.gov/search/");
  url.searchParams.set("q", query);
  url.searchParams.set("fo", "json");
  url.searchParams.set("c", RESULTS_PER_SOURCE);
  url.searchParams.set("at", "results,pagination"); // only the parts we use
  // Only items you can actually look at online (skips catalog-only entries).
  // Note: in this filter "|" means AND, not OR. Every digitized document we've
  // seen (scans, PDFs, newspapers) has an image, so "image" alone covers them.
  // Audio and video recordings are left out for now.
  url.searchParams.set("fa", "online-format:image");
  // The Library's own date filter works well, since its dates are tidy.
  // It needs both ends, so a blank one becomes year 1000 or 2100.
  if (range.from || range.to) {
    url.searchParams.set("dates", `${range.from || 1000}/${range.to || 2100}`);
  }

  const data = await politeLocRequest(url);
  let results = (data.results || []).map(cleanLocItem);

  // Double-check with the same year reader DPLA uses, so both archives
  // follow one rule.
  let undated = 0;
  if (range.from || range.to) {
    results = results.filter((item) => {
      const verdict = fitsRange(item.date, range);
      if (verdict === null) undated += 1;
      return verdict === true;
    });
  }

  return {
    total: (data.pagination && data.pagination.of) || 0,
    results,
    undated,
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

// Europeana's "year" is missing on many records, but they often carry a
// date span instead, like "1913-02-09/1913-02-19". Use whichever has a year.
function europeanaDate(item) {
  const year = first(item.year);
  if (year) return String(year);
  const labels = (item.edmTimespanLabel || []).map((l) => (typeof l === "string" ? l : l && l.def));
  const label = labels.find((l) => typeof l === "string" && yearRange(l));
  if (!label) return null;
  const [start, end] = label.split("/");
  return end && end !== start ? `${start}–${end}` : start; // "1911-08-06/1911-08-06" -> "1911-08-06"
}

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
    title: first(item.title) || "Untitled",
    date: europeanaDate(item),
    type: EUROPEANA_TYPES[item.type] || null,
    institution: first(item.dataProvider) || first(item.provider) || null,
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
  const url = new URL("https://api.europeana.eu/record/v2/search.json");
  for (const [name, value] of Object.entries(params)) {
    if (value != null) url.searchParams.set(name, value);
  }
  return withTimeLimit(TIMEOUT_MS, async (signal) => {
    const response = await fetch(url, { headers: { "X-Api-Key": EUROPEANA_KEY }, signal });
    if (response.status === 401 || response.status === 403) {
      throw new Error("Europeana rejected the API key. Check EUROPEANA_API_KEY in your .env file.");
    }
    if (!response.ok) {
      console.error(`Europeana answered with status ${response.status}`);
      throw new Error("Europeana couldn't complete this search just now. Try again in a minute to include its results.");
    }
    return response.json();
  });
}

async function searchEuropeana(query, range) {
  if (range.from || range.to) return searchEuropeanaByDate(query, range);
  const data = await europeanaRequest({ query, rows: RESULTS_PER_SOURCE, profile: "standard" });
  return {
    total: data.totalResults || 0,
    results: (data.items || []).map(cleanEuropeanaItem),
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
  const otherPages = await Promise.all(
    Array.from({ length: Math.max(0, pageCount - 1) }, (_, i) => page(i + 2))
  );
  const downloaded = [firstPage, ...otherPages].flatMap((p) => p.items || []);

  // Too many matches to check them all: also add Europeana's own year filter,
  // which reaches further for records that do have a year.
  const notes = [];
  let fromEuropeanaFilter = [];
  if (downloaded.length < totalMatches) {
    const filtered = await europeanaRequest({
      query,
      rows: EUROPEANA_PAGE_SIZE,
      profile: "standard",
      qf: `YEAR:[${range.from || "*"} TO ${range.to || "*"}]`,
    });
    fromEuropeanaFilter = filtered.items || [];
    notes.push(
      `Europeana has ${totalMatches.toLocaleString()} matches; dates were checked for the top ` +
        `${downloaded.length.toLocaleString()}. Add more search words to narrow it.`
    );
  }

  const seen = new Set();
  const inRange = [];
  let undated = 0;
  for (const raw of [...downloaded, ...fromEuropeanaFilter]) {
    if (seen.has(raw.id)) continue;
    seen.add(raw.id);
    const item = cleanEuropeanaItem(raw);
    const verdict = fitsRange(item.date, range);
    if (verdict === null) undated += 1;
    else if (verdict) inRange.push(item);
  }

  return { total: inRange.length, results: inRange.slice(0, RESULTS_PER_SOURCE), undated, notes };
}

// ---------- Searching everything and merging ----------

// siteSearch: the archive's own search page, used for "see all similar items" links.
// inSentence: how the name reads mid-sentence ("Results from the Library of Congress ...").
const SOURCES = [
  { name: "DPLA", inSentence: "DPLA", search: searchDpla, siteSearch: "https://dp.la/search?q=" },
  { name: "Library of Congress", inSentence: "the Library of Congress", search: searchLoc, siteSearch: "https://www.loc.gov/search/?q=" },
  { name: "Europeana", inSentence: "Europeana", search: searchEuropeana, siteSearch: "https://www.europeana.eu/en/search?query=" },
].filter((source) => {
  // Europeana is optional: without a key, the site still works with the others.
  if (source.name === "Europeana" && (!EUROPEANA_KEY || EUROPEANA_KEY.startsWith("paste-"))) {
    console.warn("No Europeana key in .env, so Europeana is left out of searches.");
    return false;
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
    .replace(/\p{N}+/gu, " ") // numbers (dates, issue and frame numbers)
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
  if (title) keys.push(`title|${title}|${item.institution}`);
  // Different newspapers printed on the same day are different sources, so
  // newspapers are only grouped by title (their pages share one).
  if (hasDayOrMonth(item.date) && item.type !== "Newspaper") {
    keys.push(`date|${item.date}|${item.type}|${item.institution}`);
  }
  return keys;
}

function groupSimilar(results, source, query) {
  const groups = []; // in order of their best card
  const groupByKey = new Map();
  for (const item of results) {
    const keys = groupingKeys(item);
    const match = keys.map((key) => groupByKey.get(key)).find(Boolean);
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
async function searchOneSource(source, query, range) {
  const key = `${source.name}|${query.toLowerCase()}|${range.from || ""}-${range.to || ""}`;
  const saved = fromCache(key);
  if (saved) return saved;
  const fresh = await source.search(query, range);
  saveToCache(key, fresh); // only successful answers are remembered
  return fresh;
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

// range: { from, to } years; either can be null (no limit on that end).
async function searchAll(query, range) {
  // Ask every archive at the same time; if one fails, keep the others.
  const answers = await Promise.allSettled(SOURCES.map((s) => searchOneSource(s, query, range)));

  const counts = {};
  const problems = [];
  const notes = [];
  const scoredLists = []; // one list per archive that answered
  let undated = 0;

  // Score every result (see relevance.js). Copies are made, so the cached
  // answers stay untouched.
  const search = relevance.readSearch(query);
  answers.forEach((answer, i) => {
    const name = SOURCES[i].name;
    if (answer.status === "fulfilled") {
      counts[name] = answer.value.total;
      undated += answer.value.undated || 0;
      notes.push(...(answer.value.notes || []));
      const results = answer.value.results;
      scoredLists.push({
        source: SOURCES[i],
        items: results.map((item, position) => ({
          ...item,
          ...relevance.scoreResult(item, search, position, results.length),
        })),
      });
    } else {
      const reason = answer.reason && answer.reason.name === "TimeoutError"
        ? `Results from ${SOURCES[i].inSentence} are still on their way, so this list doesn't include them yet. Try the search again in a minute.`
        : answer.reason.message;
      console.error(`${name} search failed:`, reason);
      problems.push(reason);
    }
  });

  if (undated > 0) {
    notes.push(`${undated.toLocaleString()} result${undated === 1 ? "" : "s"} without a readable date ${undated === 1 ? "was" : "were"} left out.`);
  }

  // Lower results dated far from the topic's core period (worked out across
  // all archives together), then sort each archive's list by score.
  const period = relevance.applyPeriod(scoredLists.flatMap((list) => list.items), range);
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
  }));
  return { results, counts, problems, notes, period };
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

// ---------- The web server itself ----------

function sendJson(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  // The page asking for search results
  if (url.pathname === "/api/search") {
    const query = (url.searchParams.get("q") || "").trim();
    if (!query) return sendJson(res, 400, { error: "Type something to search for." });

    const from = readYear(url.searchParams.get("from"));
    const to = readYear(url.searchParams.get("to"));
    if (from.error || to.error) return sendJson(res, 400, { error: from.error || to.error });
    if (from.year && to.year && from.year > to.year) {
      return sendJson(res, 400, { error: "The \"From\" year is after the \"To\" year." });
    }

    const combined = await searchAll(query, { from: from.year, to: to.year });
    if (combined.problems.length === SOURCES.length) {
      return sendJson(res, 502, { error: combined.problems.join(" ") });
    }
    return sendJson(res, 200, combined);
  }

  // Anything else: show the search page
  if (url.pathname === "/" || url.pathname === "/index.html") {
    const page = fs.readFileSync(path.join(__dirname, "public", "index.html"));
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(page);
  }

  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("Not found");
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
