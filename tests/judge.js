// tests/judge.js — a page, on this computer only, for judging search results.
//
// Start the site first (npm start), then in a second Terminal window:
//   node tests/judge.js before        (before a ranking change)
//   node tests/judge.js after         (after it, with the site restarted)
// and open http://127.0.0.1:3200. The scores are at http://127.0.0.1:3200/scores
//
// Settings (all optional):
//   SITE=http://localhost:3000   the site to ask
//   JUDGE_PORT=3200              where this page runs
//
// It saves your verdicts in tests/results/judgments.json. For National
// Archives results it saves only counts, as that archive's terms require.
// It never sees or prints the API keys.

const http = require("http");
const fs = require("fs");
const path = require("path");
const lib = require("./judge-lib");

// The Library of Congress allows 20 requests a minute and blocks for an hour
// beyond that; one search can use 5. So searches are sent one at a time, at
// least this long after the previous answer.
const GAP_MS = 25000;
// If an archive is still working, ask again (up to this many times).
const LATE_TRIES = 2;
const REQUEST_LIMIT_MS = 120000;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function createJudge({ site, run, resultsDir, gapMs = GAP_MS }) {
  const memory = new Map(); // search -> the top 10 being judged (never saved as is)
  const fetching = new Map(); // search -> the request already on its way
  let line = Promise.resolve(); // the waiting line: one request at a time
  let lastAnswer = 0;
  let nextId = 1;

  // Ask the site, never sooner than gapMs after its previous answer.
  async function askSite(search) {
    await sleep(Math.max(0, lastAnswer + gapMs - Date.now()));
    const params = new URLSearchParams({ q: search.q });
    if (search.from) params.set("from", search.from);
    if (search.to) params.set("to", search.to);
    let response;
    try {
      response = await fetch(`${site}/api/search?${params}`, { signal: AbortSignal.timeout(REQUEST_LIMIT_MS) });
    } catch {
      throw new Error(`Couldn't reach the site at ${site}. Is it running (npm start)?`);
    } finally {
      lastAnswer = Date.now();
    }
    // (The error here is deliberately our own words: the computer's own error
    // could quote part of the answer.)
    const answer = await response.json().catch(() => null);
    lastAnswer = Date.now();
    if (!response.ok || !answer || !Array.isArray(answer.results)) {
      throw new Error(answer?.error || "The site's answer couldn't be read.");
    }
    return answer;
  }

  // Get one search's top 10, waiting our turn in line.
  function fetchSearch(search) {
    const key = lib.searchKey(search);
    if (fetching.has(key)) return fetching.get(key);
    const job = line.then(async () => {
      let answer = await askSite(search);
      for (let i = 0; i < LATE_TRIES && answer.stillComing?.length; i++) answer = await askSite(search);
      const data = lib.loadData(resultsDir);
      const held = {
        id: nextId++,
        items: lib.topResults(data, search, answer),
        about: { missing: lib.missingArchives(answer), asked: answer.sources || [], fetched: new Date().toISOString() },
      };
      lib.record(data, run, search, held.items, held.about);
      lib.saveData(resultsDir, data);
      memory.set(key, held);
      return held;
    });
    line = job.catch(() => {}); // a failed search doesn't block the line
    fetching.set(key, job);
    const done = () => fetching.delete(key);
    job.then(done, done);
    return job;
  }

  // What the page is told about one search. `again` asks the site afresh.
  async function showSearch(n, again) {
    const { searches, errors } = lib.loadSearches(resultsDir);
    const search = searches[n];
    if (!search) return { error: "There is no such search." };
    const about = { run, n, count: searches.length, search, errors };
    let held = memory.get(lib.searchKey(search));
    if (!held || again) {
      const saved = lib.scoreSearch(lib.loadData(resultsDir), run, search);
      // Already finished earlier: don't ask again unless you say so.
      if (saved?.final && !again) return { ...about, finished: saved };
      held = await fetchSearch(search);
    }
    return { ...about, id: held.id, items: held.items, missing: held.about.missing };
  }

  // Save one verdict.
  function judge({ n, id, i, verdict }) {
    const search = lib.loadSearches(resultsDir).searches[n];
    const held = search && memory.get(lib.searchKey(search));
    const item = held?.id === id ? held.items[i] : null;
    if (!item || !Object.hasOwn(lib.POINTS, verdict)) return false;
    const data = lib.loadData(resultsDir);
    item.verdict = verdict;
    if (lib.canSave(item)) {
      // Two results can share a link; they share the verdict too.
      held.items.forEach((other) => { if (lib.canSave(other) && other.link === item.link) other.verdict = verdict; });
      (data.verdicts[lib.searchKey(search)] ||= {})[item.link] = verdict;
    }
    lib.record(data, run, search, held.items, held.about);
    lib.saveData(resultsDir, data);
    return true;
  }

  function scores(url) {
    const data = lib.loadData(resultsDir);
    const runs = Object.keys(data.runs);
    const a = url.searchParams.get("a") || (runs.includes("before") ? "before" : runs[0] || run);
    const b = url.searchParams.get("b") || (runs.includes("after") ? "after" : runs.find((r) => r !== a) || a);
    const compared = lib.compareRuns(data, lib.loadSearches(resultsDir).searches, a, b);
    return { runs, a, b, a_overall: compared.a, b_overall: compared.b, rows: compared.rows, fair: compared.fair };
  }

  const server = http.createServer(async (req, res) => {
    const send = (status, type, body) => {
      res.writeHead(status, {
        "Content-Type": type,
        "Cache-Control": "no-store", // the browser must not keep copies either
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": "default-src 'self'; img-src http: https:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'",
      });
      res.end(body);
    };
    const json = (status, body) => send(status, "application/json; charset=utf-8", JSON.stringify(body));
    try {
      // Refuse requests addressed to any other name (another website trying
      // to reach this page through your browser).
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || "")) return json(403, { error: "Not allowed." });
      const url = new URL(req.url, "http://localhost");
      if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/scores")) {
        return send(200, "text/html; charset=utf-8", fs.readFileSync(path.join(__dirname, "judge-page.html")));
      }
      if (req.method === "GET" && url.pathname === "/search") {
        return json(200, await showSearch(Number(url.searchParams.get("n")) || 0, url.searchParams.get("again") === "1"));
      }
      if (req.method === "GET" && url.pathname === "/score-data") return json(200, scores(url));
      // Only this page can send "application/json" here; other websites can't.
      if (req.method === "POST" && url.pathname === "/verdict" && req.headers["content-type"] === "application/json") {
        let body = "";
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 1000) return json(400, { error: "Too long." });
        }
        return judge(JSON.parse(body)) ? json(200, { saved: true })
          : json(409, { error: "That verdict couldn't be saved. Reload the page and try again." });
      }
      return json(404, { error: "Not found." });
    } catch (err) {
      return json(500, { error: err.message });
    }
  });
  return server;
}

module.exports = { createJudge, GAP_MS };

if (require.main === module) {
  const run = process.argv[2];
  if (!run || !/^[a-z0-9][a-z0-9_-]*$/i.test(run)) {
    console.error("Give this run a name, for example:  node tests/judge.js before");
    process.exit(1);
  }
  const site = (process.env.SITE || "http://localhost:3000").replace(/\/+$/, "");
  const port = Number(process.env.JUDGE_PORT) || 3200;
  const resultsDir = path.join(__dirname, "results");
  lib.loadSearches(resultsDir).errors.forEach((e) => console.log(e));
  const server = createJudge({ site, run, resultsDir });
  server.on("error", (err) => {
    console.error(err.code === "EADDRINUSE" ? `Port ${port} is already in use. Try JUDGE_PORT=3201.` : err.message);
    process.exit(1);
  });
  // 127.0.0.1 only: nobody else on your network can open it.
  server.listen(port, "127.0.0.1", () => {
    console.log(`Judging run "${run}" (asking ${site}).`);
    console.log(`Open http://127.0.0.1:${port}   Scores: http://127.0.0.1:${port}/scores`);
    console.log("Press Control + C here to stop. Your verdicts are already saved.");
  });
}
