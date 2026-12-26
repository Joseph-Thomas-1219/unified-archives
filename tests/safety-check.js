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

// Each part has its own server, so they can run at the same time.
const PARTS = [
  [archivePromises, 3181, {}],
  [whatIsShown, 3182, {}],
  [monthlyLimit, 3183, { NARA_MONTHLY_LIMIT: "3" }],
  [dailyLimit, 3184, { NARA_DAILY_LIMIT: "1" }],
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
