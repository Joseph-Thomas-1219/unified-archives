// tests/safety-check.js — the promises the site makes to the archives and to
// its visitors: limits, what is never saved, and what is never shown.
//
// Usage:  node tests/safety-check.js
// Starts the real server with made-up archives (test-site.js), so it needs no
// internet and no keys. Prints pass/fail for each check and exits with an
// error code if any check fails.

const { startSite, library, nationalArchives, KEYS } = require("./test-site");

let failures = 0;
function check(name, ok) {
  if (!ok) failures += 1;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}`);
}
const MINUTE = 60 * 1000;

async function archivePromises(site) {
  // ---------- The National Archives' terms ----------
  const first = await site.counting(() => site.search("parade"));
  check(`a search asks the National Archives once (${nationalArchives(first.asked).length})`, nationalArchives(first.asked).length === 1);
  const second = await site.counting(() => site.search("parade"));
  check("its answers are never saved: the same search asks it again", nationalArchives(second.asked).length === 1);
  check("the other archives' answers are saved, so they aren't asked again", second.asked.length === 1);
  check(`its requests are counted (${site.usage().monthCount})`, site.usage().monthCount === 2 && site.usage().dayCount === 2);

  // ---------- The Library's "too many requests" ----------
  const refused = await site.counting(() => site.search("slowdown"));
  check("the Library says 429: the other archives' results are still shown", refused.result.results.length > 0);
  await site.moveClock(2 * MINUTE); // past our own 15-a-minute limit
  const after = await site.counting(() => site.search("picnic"));
  check(`after that, the site leaves the Library alone (${library(after.asked).length} requests)`, library(after.asked).length === 0 && after.asked.length > 0);
  check("and the page says it's for up to an hour", after.result.problems.some((p) => /slow down.*up to an hour/.test(p)));
  await site.moveClock(56 * MINUTE); // 58 in all
  const almost = await site.counting(() => site.search("orchard"));
  check("still after 58 minutes, since the Library's block lasts an hour", library(almost.asked).length === 0);
  await site.moveClock(3 * MINUTE);
  const free = await site.counting(() => site.search("lighthouse"));
  check(`after an hour it asks again (${library(free.asked).length})`, library(free.asked).length === 3);
}

async function whatIsShown(site) {
  const everything = JSON.stringify(await site.search("badlinks"));
  check("links that aren't ordinary web links are never sent to the page", !/javascript:|data:text/.test(everything));

  const shared = await site.search("sharedrecord");
  const copies = shared.results.filter((r) => r.link === "https://catalog.archives.gov/id/500");
  check(`a record in both DPLA and the National Archives shows once, as the National Archives' (${copies.map((r) => r.source)})`,
    copies.length === 1 && copies[0].source === "National Archives");

  // ---------- Files ----------
  const page = await site.get("/");
  check("the search page is served", page.status === 200 && page.text.includes("Unified Archives"));
  const privateFiles = ["/..%2fserver.js", "/%2e%2e%2fserver.js", "/..%2ftests%2fsafety-check.js", "/..%2f.env", "/.env", "/server.js", "/fonts/..%2f..%2frelevance.js", "/%00"];
  const answers = await Promise.all(privateFiles.map((address) => site.get(address)));
  const leaked = privateFiles.filter((_, i) => answers[i].status !== 404);
  check(`files outside the public folder are refused${leaked.length ? ": " + leaked : ""}`, leaked.length === 0);

  const mark = page.headers.get("etag");
  const ask = (address, etag) => site.get(address, { headers: { "If-None-Match": etag } });
  const again = await ask("/", mark);
  check(`a browser that has the page isn't sent it again (${again.status})`, Boolean(mark) && again.status === 304 && again.text === "");
  check("but it must ask each time, so a new version shows at once", page.headers.get("cache-control") === "no-cache");
  const older = await ask("/", 'W/"an-older-version"');
  check("a browser with an older version gets the new one", older.status === 200 && older.text === page.text);
  check("a file that doesn't exist is still not found", (await ask("/nothing.html", mark)).status === 404);

  // ---------- Keys ----------
  const texts = [everything, page.text, JSON.stringify(shared), (await site.get("/api/search-status?q=badlinks")).text, site.log()];
  check("the archives' keys never appear in an answer or in the log", !texts.some((text) => Object.values(KEYS).some((key) => text.includes(key))));
}

async function monthlyLimit(site) {
  for (const words of ["one", "two", "three"]) await site.search(words);
  const past = await site.counting(() => site.search("four"));
  check("past the monthly limit, the National Archives isn't asked", nationalArchives(past.asked).length === 0 && site.usage().monthCount === 3);
  check("and the page says why", past.result.problems.some((p) => /until the 1st of next month/.test(p)));
  check("while the other archives still answer", past.result.results.length > 0);
}

async function dailyLimit(site) {
  await site.search("one");
  const past = await site.counting(() => site.search("two"));
  check("past the daily limit, the National Archives isn't asked", nationalArchives(past.asked).length === 0 && site.usage().dayCount === 1);
  check("and the page says it's only for today", past.result.problems.some((p) => /rest of today/.test(p)));
}

async function requestLimits(site) {
  const long = await site.counting(() => site.get(`/api/search?q=${"a".repeat(8000)}`));
  check(`an 8,000-letter search is refused, and no archive is asked (${long.result.status})`, long.result.status === 400 && long.asked.length === 0);
  const title = "The life and adventures of a pioneer family, ".repeat(6).trim(); // 269 letters
  check("a long pasted title still works", (await site.search(title)).results.length > 0);
  for (const method of ["POST", "HEAD", "DELETE"]) {
    const answer = await site.counting(() => site.get("/api/search?q=picnic", { method }));
    check(`${method} doesn't start a search (${answer.result.status})`, answer.result.status === 405 && answer.asked.length === 0);
  }
  check("HEAD still works for the page", (await site.get("/", { method: "HEAD" })).status === 200);
}

// On the host, each visitor has their own limit, however they arrive.
async function visitorLimits(site) {
  const as = (visitor, words, pretend = "9.9.9.9") => site.get(`/api/search?q=${words}`,
    { headers: { "CF-Connecting-IP": visitor, "X-Forwarded-For": `${pretend}, 10.0.0.1` } }); // the same last proxy for everyone
  const busy = [];
  for (let i = 0; i < 130; i += 13) {
    busy.push(...await Promise.all(Array.from({ length: 13 }, (_, n) => as("1.1.1.1", `word${i + n}`, `5.5.5.${i + n}`))));
  }
  const refused = busy.filter((a) => a.status === 429).length;
  check(`one visitor's 130 new searches: 10 are refused, even pretending to be others (${refused})`, refused === 10);
  check("another visitor behind the same proxy isn't affected", (await as("2.2.2.2", "newcomer")).status === 200);
  check("no visitor's address is written in the log", /CF-Connecting-IP/.test(site.log()) && !/1\.1\.1\.1|2\.2\.2\.2/.test(site.log()));
}

// Each part has its own server, so they can run at the same time.
const PARTS = [
  [archivePromises, 3181, {}],
  [whatIsShown, 3182, {}],
  [monthlyLimit, 3183, { NARA_MONTHLY_LIMIT: "3" }],
  [dailyLimit, 3184, { NARA_DAILY_LIMIT: "1" }],
  [requestLimits, 3185, {}],
  [visitorLimits, 3186, { TRUST_PROXY: "1" }],
];
Promise.all(PARTS.map(async ([part, port, settings]) => {
  let site;
  try {
    site = await startSite(port, settings);
    await part(site);
  } catch (err) {
    check(`${part.name} ran to the end (${err.message})`, false);
  } finally {
    if (site) site.stop();
  }
})).then(() => {
  console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
});
