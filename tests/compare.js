// tests/compare.js — judge a ranking change fairly, on this computer only.
//
//   node --env-file=.env tests/compare.js next-round      then open http://127.0.0.1:3201
//
// Each search is sent to the archives ONCE. The same answers are then put in
// order twice: by the old ranking rules (relevance.js as saved in the git
// branch or commit you name) and by the new ones (relevance.js as it is now).
// The page shows only the results that are in one top 10 but not the other
// (the rest count the same for both), mixed together, without saying which
// rules picked what, so a verdict can't favour one side. Scores: /scores
//
// While working on the rules, add "tune" to load the original 12 searches
// instead, and see both orders at /tuning. The 10 new searches
// (new-searches.json) are for one fair test at the end.
//
// Add "newspapers" to compare with the Library of Congress's books and
// newspapers in the lists, as if their button had been pressed. It uses the 10
// searches in newspaper-searches.json.
//
// It runs the real code in server.js, without starting the website. Stop the
// site (npm start) first, so the two don't ask the Library of Congress at once.
//
// Your verdicts are saved in tests/results/compare/. The National Archives'
// terms forbid storing its results: they stay in this program's memory until
// it stops, and only counts of your verdicts are saved.

const http = require("http");
const fs = require("fs");
const path = require("path");
const Module = require("module");
const { execFileSync } = require("child_process");
const lib = require("./judge-lib");

const ROOT = path.join(__dirname, "..");
const PORT = Number(process.env.JUDGE_PORT) || 3201;
const RESULTS = path.join(__dirname, "results", "compare");
const withNewspapers = process.argv[3] === "newspapers";
// Between searches: 3 Library requests each (5 with newspapers), 15 a minute allowed.
const GAP_MS = withNewspapers ? 21000 : 14000;
const SETS = { new: require(withNewspapers ? "./newspaper-searches.json" : "./new-searches.json"), old: require("./ranking-searches.json") };
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// Run some code as if it were a file in the site's main folder.
function runCode(name, code) {
  const file = path.join(ROOT, name);
  const m = new Module(file);
  m.filename = file;
  m.paths = Module._nodeModulePaths(ROOT);
  m._compile(code, file);
  return m.exports;
}

const oldCommit = process.argv[2] || "next-round";
const tuningOnly = process.argv[3] === "tune";
const oldRules = runCode("relevance-old.js", execFileSync("git", ["show", `${oldCommit}:relevance.js`], { cwd: ROOT, encoding: "utf8" }));
const newRules = () => runCode("relevance-new.js", fs.readFileSync(path.join(ROOT, "relevance.js"), "utf8"));

// The site's code, minus its last lines (which start the website), and with
// the ranking rules replaceable.
const serverCode = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
const end = serverCode.lastIndexOf("server.listen(");
const rulesLine = 'const relevance = require("./relevance");';
if (end < 0 || !serverCode.includes(rulesLine)) throw new Error("server.js has changed; compare.js needs updating.");
const site = runCode("server.js", serverCode.slice(0, end).replace(rulesLine, "let relevance;") +
  "\nmodule.exports = { SOURCES, searchAll, searchKey, saveToCache, useRules: (r) => { relevance = r; } };");

// Ask each archive only once per search, and keep its answer in memory.
for (const source of site.SOURCES) {
  const ask = source.search.bind(source);
  const kept = new Map();
  source.forget = (query, range) => kept.delete(JSON.stringify([query, range])); // so it can be asked again
  // parts: only when the site asks again for a part that was missing.
  source.search = (query, range, parts) => {
    const key = JSON.stringify([query, range]);
    if (!kept.has(key) || parts) {
      const answer = ask(query, range, parts);
      kept.set(key, answer);
      answer.catch(() => kept.delete(key)); // a failure isn't kept
    }
    return kept.get(key);
  };
}

let line = Promise.resolve(); // one ranking at a time: the rules are switched in between
function order(search, rules) {
  const job = line.then(() => {
    site.useRules(rules);
    return site.searchAll({ query: search.q, range: { from: search.from || null, to: search.to || null }, includeUndated: false });
  });
  line = job.catch(() => {});
  return job;
}

// Do what the books-and-newspapers button does: search them and save the
// answer, which searchAll then includes. Kept a day, so judging can take a while.
// False if they didn't all come through, even at the second try.
async function addNewspapers(search) {
  const range = { from: search.from || null, to: search.to || null };
  const part = site.SOURCES.find((s) => s.partOf);
  let mostLines = -1; // newspaper pages with their lines, in the best answer so far
  for (let i = 0; i < 2; i++) {
    if (i) await sleep(30000);
    try {
      const answer = await part.search(search.q, range);
      const withLines = answer.results.filter((item) => item.passage).length;
      if (withLines > mostLines) {
        mostLines = withLines;
        site.saveToCache(site.searchKey(part, search.q, range), answer, 24 * 60 * 60 * 1000);
      }
      const withoutLines = answer.results.filter((item) => item.pageFile && !item.passage).length;
      if (withoutLines) console.warn(`${search.q}: ${withoutLines} newspaper pages came without their lines`);
      if (!answer.incomplete && !withoutLines) return true;
      part.forget(search.q, range); // try once more
    } catch (err) {
      console.warn(`${search.q}: books and newspapers failed (${err.message})`);
    }
  }
  return false;
}

const changed = []; // the new searches whose top 10 differs between the rules
let loaded = false;
const ready = new Map(); // search key -> null, or an error
async function fetchAll() {
  for (const search of tuningOnly ? SETS.old : SETS.new) {
    const started = Date.now();
    const books = withNewspapers ? addNewspapers(search) : true; // asked at the same time
    let answer;
    for (let i = 0; i < 4; i++) {
      answer = await order(search, oldRules);
      if (!answer.stillComing.length) break;
      await sleep(15000);
    }
    const missing = lib.missingArchives(answer);
    if (!(await books)) missing.push("Library of Congress books and newspapers");
    ready.set(lib.searchKey(search), missing);
    console.log(`${search.q}: ${answer.results.length} results; missing: ${missing.join(", ") || "none"}`);
    await sleep(Math.max(0, started + GAP_MS - Date.now()));
  }
  if (!tuningOnly) {
    for (const search of SETS.new) if ((await hold(search)).items.length) changed.push(search);
    console.log(`${changed.length} of ${SETS.new.length} searches have a different top 10.`);
  }
  loaded = true;
  console.log("All searches are loaded.");
}

// ---------- Judging: both top 10s, mixed ----------
const held = new Map(); // search key -> { id, items, before, after, about }
let nextId = 1;

// A fixed shuffle: by a number made from the link, so the order says nothing.
const mix = (text) => [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);

async function hold(search) {
  const key = lib.searchKey(search);
  if (held.has(key)) return held.get(key);
  const data = lib.loadData(RESULTS);
  const pool = new Map();
  const top = async (rules) => {
    const answer = await order(search, rules);
    return lib.topResults(data, search, answer).map((item) => {
      const name = item.link || `${item.source}|${item.title}|${item.date}`;
      if (!pool.has(name)) pool.set(name, item);
      return pool.get(name); // the same card in both lists shares one verdict
    });
  };
  const allBefore = await top(oldRules);
  const allAfter = await top(newRules());
  const before = allBefore.filter((item) => !allAfter.includes(item));
  const after = allAfter.filter((item) => !allBefore.includes(item));
  const items = [...pool.entries()].sort((a, b) => mix(a[0]) - mix(b[0])).map(([, item]) => item)
    .filter((item) => before.includes(item) || after.includes(item));
  const entry = { id: nextId++, items, before, after, about: { missing: ready.get(key), asked: [], fetched: new Date().toISOString() } };
  held.set(key, entry);
  return entry;
}

function save(search, entry) {
  const data = lib.loadData(RESULTS);
  for (const item of entry.items) {
    if (lib.canSave(item) && item.verdict) (data.verdicts[lib.searchKey(search)] ||= {})[item.link] = item.verdict;
  }
  lib.record(data, "before", search, entry.before, entry.about);
  lib.record(data, "after", search, entry.after, entry.about);
  lib.saveData(RESULTS, data);
}

function scores() {
  const c = lib.compareRuns(lib.loadData(RESULTS), changed, "before", "after");
  return { runs: ["before", "after"], a: "before", b: "after", a_overall: c.a, b_overall: c.b, rows: c.rows, fair: c.fair };
}

// For whoever is tuning: the original 12 only, old order beside new.
async function tuning(n) {
  const search = SETS.old[n];
  const show = (r) => (r.source === "National Archives" ? "[National Archives result]"
    : `[${r.source}] ${r.title.slice(0, 95)} | ${r.date || "no date"} | ${r.type || "?"} | ${r.score} ${r.tier}`);
  const before = (await order(search, oldRules)).results;
  const after = (await order(search, newRules())).results;
  const was = new Map(before.map((r, i) => [r.link || r.title, i + 1]));
  const now = new Map(after.map((r, i) => [r.link || r.title, i + 1]));
  return [
    `## ${n + 1}. ${search.q}`,
    ...after.slice(0, 12).map((r, i) => `${String(i + 1).padStart(2)} (was ${was.get(r.link || r.title) || "-"}) ${show(r)}`),
    ...before.slice(0, 10).filter((r) => (now.get(r.link || r.title) || 999) > 10).map((r) => `   left the top 10, now ${now.get(r.link || r.title) || "-"}: ${show(r)}`),
  ].join("\n");
}

const server = http.createServer(async (req, res) => {
  const send = (status, type, body) => {
    res.writeHead(status, {
      "Content-Type": type,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'self'; img-src http: https:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    });
    res.end(body);
  };
  const json = (status, body) => send(status, "application/json; charset=utf-8", JSON.stringify(body));
  try {
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || "")) return json(403, { error: "Not allowed." });
    const url = new URL(req.url, "http://localhost");
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/scores")) {
      return send(200, "text/html; charset=utf-8", fs.readFileSync(path.join(__dirname, "judge-page.html")));
    }
    if (req.method === "GET" && url.pathname === "/tuning" && tuningOnly && loaded) {
      return send(200, "text/plain; charset=utf-8", (await Promise.all(SETS.old.map((_, n) => tuning(n)))).join("\n\n"));
    }
    if (!loaded) return json(503, { error: "The searches are still loading. Try again in a few minutes." });
    if (req.method === "GET" && url.pathname === "/score-data") return json(200, scores());
    if (req.method === "GET" && url.pathname === "/search") {
      const n = Number(url.searchParams.get("n")) || 0;
      const search = changed[n];
      if (!search) return json(404, { error: "There is no such search." });
      const entry = await hold(search);
      return json(200, { run: "only results that changed, old and new mixed", n, count: changed.length, search, errors: [], id: entry.id, items: entry.items, missing: entry.about.missing });
    }
    if (req.method === "POST" && url.pathname === "/verdict" && req.headers["content-type"] === "application/json") {
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 1000) return json(400, { error: "Too long." });
      }
      const { n, id, i, verdict } = JSON.parse(body);
      const search = changed[n];
      const entry = search && held.get(lib.searchKey(search));
      const item = entry?.id === id ? entry.items[i] : null;
      if (!item || !Object.hasOwn(lib.POINTS, verdict)) return json(409, { error: "That verdict couldn't be saved. Reload the page and try again." });
      item.verdict = verdict;
      save(search, entry);
      return json(200, { saved: true });
    }
    return json(404, { error: "Not found." });
  } catch (err) {
    return json(500, { error: err.message });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Comparing ${oldCommit} (old) with relevance.js as it is now (new). Open http://127.0.0.1:${PORT}`);
  fetchAll().catch((err) => console.error("Loading stopped:", err.message));
});
