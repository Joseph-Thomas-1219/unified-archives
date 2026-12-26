// tests/archives-stub.js — stands in for all four archives in
// safety-check.js and reliability-check.js, so nothing is asked of the real
// ones. test-site.js loads it before server.js; it replaces fetch with
// made-up, hand-written answers shaped like the real ones.
//
// Words in the search choose what goes wrong. Several can be used at once:
//   badlinks       links that must never be shown (DPLA, the Library, Europeana)
//   sharedrecord   DPLA also carries one of the National Archives' records
//   slowdown       the Library answers 429, "too many requests"
//   slowlibrary    the Library takes 2 seconds
//   library40      the Library takes 40 seconds
//   libraryhangs   the Library never answers
//   slownara       the National Archives takes 7 seconds
//   onlylibrary    nobody else has any results
//   oddrecords     every archive sends an empty record and a garbled one
//   photosfail     the Library's photos search fails
//   newspapersfail the Library's newspapers search fails
//   once           with either of those: only the first time
//   pagefails      one page of Europeana's results fails (searches with years)

// With TEST_SPEED=10, every wait in the server is 10 times shorter, so a
// 60-second limit can be checked in 6 seconds.
const SPEED = Number(process.env.TEST_SPEED) || 1;
const realTimeout = global.setTimeout;
global.setTimeout = (work, ms, ...rest) => realTimeout(work, ms / SPEED, ...rest);

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
const many = (count, make) => Array.from({ length: count }, (_, i) => make(i));

// Messages from the check move the server's clock forward by that many
// milliseconds, so it doesn't have to wait out hour-long limits.
const realNow = Date.now;
let clockAhead = 0;
Date.now = () => realNow() + clockAhead;
process.on("message", (ms) => { clockAhead += ms; });

function dpla(url, words) {
  const docs = many(10, (i) => ({
    id: `dpla-${i}`, isShownAt: `https://example.org/dpla/${i}`, dataProvider: `Library ${i}`,
    sourceResource: { title: `Made-up ${words} letter ${i}`, date: { displayDate: "1910" }, type: "text" },
  }));
  if (words.includes("badlinks")) docs[0].isShownAt = "javascript:alert(1)";
  if (words.includes("sharedrecord")) docs[0].isShownAt = "https://catalog.archives.gov/id/500";
  if (words.includes("oddrecords")) docs.splice(3, 2, null, { id: "odd", sourceResource: { subject: { name: 7 } }, dataProvider: 7 });
  return reply({ count: docs.length, docs });
}

function europeana(url, words) {
  const items = many(10, (i) => ({
    id: `/europeana/${i}`, title: [`Made-up ${words} print ${i}`], year: ["1911"], type: "IMAGE",
    dataProvider: [`Museum ${i}`], edmIsShownAt: [`https://example.eu/${i}`], country: ["Spain"],
  }));
  if (words.includes("badlinks")) items[0].edmIsShownAt = ["data:text/html,<script>alert(1)</script>"];
  if (words.includes("oddrecords")) items.splice(3, 2, null, { id: "odd", title: 7, country: 7 });
  if (words.includes("pagefails")) {
    const start = Number(url.searchParams.get("start")) || 1;
    if (start === 201) return reply({}, 503);
    items.forEach((item) => { item.id += `-${start}`; item.title[0] += ` from ${start}`; item.edmIsShownAt[0] += `-${start}`; });
    return reply({ totalResults: 480, items });
  }
  return reply({ totalResults: items.length, items });
}

function nationalArchives(url, words) {
  const records = many(10, (i) => ({ naId: 500 + i, title: `Made-up ${words} report ${i}`, productionDates: [{ year: 1912 }] }));
  if (words.includes("oddrecords")) records.splice(3, 2, null, { naId: 1, title: "Odd", ancestors: "text, not a list" });
  return reply({ body: { hits: { total: { value: records.length }, hits: records.map((record) => ({ _source: { record } })) } } });
}

const LIBRARY_FORMATS = { photos: "photo, print, drawing", manuscripts: "manuscript/mixed material", maps: "map", books: "book", newspapers: "newspaper" };
const failed = new Map(); // part and words -> how often that search has failed
function library(url, words) {
  const part = url.pathname.replace(/\//g, "");
  if (words.includes("slowdown")) return reply({}, 429);
  const results = many(10, (i) => ({
    id: `https://www.loc.gov/item/${part}-${i}/`, title: `Made-up ${words} item ${i} from ${part}`,
    date: "1913", original_format: [LIBRARY_FORMATS[part]],
  }));
  if (words.includes("badlinks")) results[0].id = "javascript:alert(1)";
  if (words.includes(`${part}fail`)) {
    const failures = (failed.get(part + words) || 0) + 1;
    failed.set(part + words, failures);
    if (failures === 1 || !words.includes("once")) return reply({}, 503);
  }
  if (words.includes("oddrecords")) results.splice(3, 2, null, { ...results[3], partof: "look collection" });
  return reply({ results, pagination: { of: results.length } });
}

function howLong(host, words) {
  if (host === "www.loc.gov" && words.includes("slowlibrary")) return 2000;
  if (host === "www.loc.gov" && words.includes("library40")) return 40000;
  if (host === "www.loc.gov" && words.includes("libraryhangs")) return 1e9;
  if (host === "catalog.archives.gov" && words.includes("slownara")) return 7000;
  return 20;
}

global.fetch = async (input) => {
  const url = new URL(String(input));
  const words = url.searchParams.get("q") || url.searchParams.get("query") || "";
  console.log(`ASKED ${url.hostname} ${url.pathname}`); // test-site.js counts these
  await pause(howLong(url.hostname, words));
  if (words.includes("onlylibrary") && url.hostname !== "www.loc.gov") return reply({ count: 0, docs: [], items: [] });
  if (url.hostname === "api.dp.la") return dpla(url, words);
  if (url.hostname === "api.europeana.eu") return europeana(url, words);
  if (url.hostname === "catalog.archives.gov") return nationalArchives(url, words);
  if (url.hostname === "www.loc.gov") return library(url, words);
  return reply({}, 500); // the Library's text service
};
