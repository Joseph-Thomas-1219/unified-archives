// server.js — the "middleman" between your web page and the archives.
//
// What it does:
//   1. Shows the search page (public/index.html) when you visit http://localhost:3000
//   2. When the page asks for /api/search?q=something, it searches DPLA and the
//      Library of Congress at the same time, tidies up both answers, and merges
//      them into one list.
// The DPLA key stays here on the server; the web page never sees it.

const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = 3000;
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

// Only allow normal web links (protects the page from odd or harmful links).
function safeLink(url) {
  const u = first(url);
  return typeof u === "string" && /^https?:\/\//i.test(u) ? u : null;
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

async function searchDpla(query) {
  const [main, ...extras] = await Promise.allSettled([
    searchDplaOnce(query, null, RESULTS_PER_SOURCE),
    ...DPLA_EXTRA_TYPES.map((t) => searchDplaOnce(query, t.type, t.count)),
  ]);
  if (main.status === "rejected") throw main.reason; // the main search must work
  // If an extra search fails, just skip it.
  const lists = [main.value.results, ...extras.filter((e) => e.status === "fulfilled").map((e) => e.value.results)];

  // The same item can turn up in the main search and a type search; keep it once.
  const seen = new Set();
  const unique = lists.map((list) =>
    list.filter((item) => {
      const key = item.link || item.title;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
  );

  // Take turns: main #1, text #1, sound #1, film #1, main #2, ...
  return { total: main.value.total, results: takeTurns(unique) };
}

// One request to DPLA, optionally limited to one type of material.
async function searchDplaOnce(query, type, count) {
  const url = new URL("https://api.dp.la/v2/items");
  url.searchParams.set("q", query);
  url.searchParams.set("page_size", count);
  if (type) url.searchParams.set("sourceResource.type", type);
  url.searchParams.set("api_key", DPLA_KEY);

  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (response.status === 401 || response.status === 403) {
    throw new Error("DPLA rejected the API key. Check the key in your .env file.");
  }
  if (!response.ok) {
    throw new Error(`DPLA had a problem (status ${response.status}).`);
  }

  const data = await response.json();
  return {
    total: data.count || 0,
    results: (data.docs || []).map(cleanDplaItem),
  };
}

// ---------- Library of Congress ----------

// Ask the Library at most once per second, one request at a time.
const LOC_GAP_MS = 1000;
let locLine = Promise.resolve(); // requests wait their turn in this line
let lastLocRequest = 0;

function politeLocFetch(url) {
  const myTurn = locLine.then(async () => {
    const wait = lastLocRequest + LOC_GAP_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastLocRequest = Date.now();
    return fetch(url, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(LOC_TIMEOUT_MS),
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
  };
}

async function searchLoc(query) {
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

  const response = await politeLocFetch(url);
  if (response.status === 429) {
    throw new Error("The Library of Congress is getting too many requests. Try again in a minute.");
  }
  if (!response.ok) {
    throw new Error(`The Library of Congress had a problem (status ${response.status}).`);
  }

  const data = await response.json();
  return {
    total: (data.pagination && data.pagination.of) || 0,
    results: reorderByWordsMatched(data.results || [], query).map(cleanLocItem),
  };
}

// The Library matches ANY of your words, so "black panthers" also brings in
// "Panther Lake, N.J." and "U.S. Ship Panther". We don't remove anything (a
// newspaper page can match inside its text, which we can't see), but records
// whose title, subjects or description contain MORE of your words move up.
// Ties keep the Library's own order.

const SKIP_WORDS = new Set(["the", "of", "and", "in", "a", "an", "to", "for", "el", "la", "los", "las", "de", "del", "y", "en"]);

// Lowercase and remove accents, so "México" matches "mexico".
function plain(text) {
  return text.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}

// "panthers" -> "panther", so singular and plural both match.
function searchWords(query) {
  return [...new Set(plain(query).match(/[\p{L}\p{N}]+/gu) || [])]
    .filter((w) => !SKIP_WORDS.has(w))
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));
}

function reorderByWordsMatched(records, query) {
  const words = searchWords(query);
  const scored = records.map((r, position) => {
    const text = plain([r.title, r.subject, r.description, r.contributor].flat().filter(Boolean).join(" "));
    return { r, position, matched: words.filter((w) => text.includes(w)).length };
  });
  scored.sort((a, b) => b.matched - a.matched || a.position - b.position);
  return scored.map((s) => s.r);
}

// ---------- Searching everything and merging ----------

// siteSearch: the archive's own search page, used for "see all similar items" links.
const SOURCES = [
  { name: "DPLA", search: searchDpla, siteSearch: "https://dp.la/search?q=" },
  { name: "Library of Congress", search: searchLoc, siteSearch: "https://www.loc.gov/search/?q=" },
];

// Group near-duplicates: results from the same institution with the same
// title (ignoring brackets, punctuation, capitals, numbers and month names)
// become one card. Examples:
//   13 frames titled "[Image from LOOK - Job 70-5607 titled Black Panthers]"
//   44 monthly logs titled "Volador (SS-490) - July 1968", "... - June 1966", ...
// each show as one card with "+ N similar items".
const MONTHS =
  /\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\b/g;

function groupingTitle(title) {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ") // punctuation and brackets -> spaces
    .replace(MONTHS, " ")
    .replace(/\p{N}+/gu, " ") // numbers (dates, issue and frame numbers)
    .replace(/\s+/g, " ")
    .trim();
}

function groupSimilar(results, source, query) {
  const groups = new Map();
  for (const item of results) {
    const key = `${groupingTitle(item.title)}|${item.institution}`;
    if (groups.has(key)) {
      groups.get(key).similarCount += 1;
    } else {
      // The archive's highest-ranked item stands in for the group.
      groups.set(key, {
        ...item,
        similarCount: 0,
        // Search the archive for the user's words plus the title minus dates/numbers,
        // so the link finds the whole group (e.g. the newspaper's matching issues).
        similarLink: source.siteSearch + encodeURIComponent(`${query} ${groupingTitle(item.title)}`),
      });
    }
  }
  return [...groups.values()];
}

// Ask one archive, using the cache when we can.
async function searchOneSource(source, query) {
  const key = `${source.name}|${query.toLowerCase()}`;
  const saved = fromCache(key);
  if (saved) return saved;
  const fresh = await source.search(query);
  saveToCache(key, fresh); // only successful answers are remembered
  return fresh;
}

// Take turns: DPLA #1, LoC #1, DPLA #2, LoC #2, ...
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

async function searchAll(query) {
  // Ask every archive at the same time; if one fails, keep the others.
  const answers = await Promise.allSettled(SOURCES.map((s) => searchOneSource(s, query)));

  const counts = {};
  const problems = [];
  const lists = [];
  answers.forEach((answer, i) => {
    const name = SOURCES[i].name;
    if (answer.status === "fulfilled") {
      counts[name] = answer.value.total;
      lists.push(groupSimilar(answer.value.results, SOURCES[i], query));
    } else {
      const reason = answer.reason && answer.reason.name === "TimeoutError"
        ? `${name} took too long to answer.`
        : answer.reason.message;
      console.error(`${name} search failed:`, reason);
      problems.push(reason);
    }
  });

  return { results: takeTurns(lists), counts, problems };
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

    const combined = await searchAll(query);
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

// "127.0.0.1" means only your own computer can open the site for now.
server.listen(PORT, "127.0.0.1", () => {
  console.log(`\nSearch site running. Open http://localhost:${PORT} in your browser.`);
  console.log("Press Control + C here to stop it.\n");
});
