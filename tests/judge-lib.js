// tests/judge-lib.js — the behind-the-scenes parts of the ranking check:
// reading the list of searches, saving your verdicts, and working out scores.
// Used by judge.js (the judging page) and judge-check.js (the offline checks).

const fs = require("fs");
const path = require("path");

// What each verdict is worth.
const POINTS = { good: 1, okay: 0.5, offtopic: 0 };
const TOP = 10;

// Only these archives' links may be saved. Anything else (above all the
// National Archives, whose terms forbid storing what its API returns) is only
// COUNTED: how many Good, Okay and Off-topic, and nothing about the records.
const MAY_SAVE_LINK = ["DPLA", "Library of Congress", "Europeana"];
const canSave = (item) => MAY_SAVE_LINK.includes(item.source) && Boolean(item.link);

// Only ordinary web addresses may be linked to or shown as pictures.
const webAddress = (text) => (typeof text === "string" && /^https?:\/\//i.test(text) ? text : null);

// ---------- The searches ----------

// A search's name in the saved file: its words and years.
const searchKey = (s) => `${s.q}|${s.from || ""}|${s.to || ""}`;

// Read the lines of my-searches.txt. Each line is a search, optionally with a
// range after a "|", such as "gold rush letters | 1848-1860".
// Returns { searches, errors }: good lines are used even if others are wrong.
function parseMySearches(text) {
  const searches = [];
  const errors = [];
  text.replace(/^\uFEFF/, "").split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return; // blank lines and notes are skipped
    const bad = (why) => errors.push(`Line ${i + 1} of my-searches.txt ("${line}") was skipped: ${why}`);
    const parts = line.split("|").map((part) => part.trim());
    if (parts.length > 2) return bad('it has more than one "|".');
    const [q, range] = parts;
    if (!q) return bad('there are no search words before the "|".');
    const search = { q, goal: "Your own search" };
    if (range) {
      // 1848-1860, 1848- (from), -1860 (up to), or one year.
      const match = range.match(/^(\d{4})?\s*([-–])?\s*(\d{4})?$/);
      if (!match || (!match[1] && !match[3]) || (match[1] && match[3] && !match[2])) {
        return bad('the years after "|" should look like 1848-1860.');
      }
      const from = match[1] ? Number(match[1]) : null;
      const to = match[3] ? Number(match[3]) : match[2] ? null : from;
      if ([from, to].some((y) => y !== null && (y < 1000 || y > 2100))) return bad("the years must be between 1000 and 2100.");
      if (from && to && from > to) return bad("the first year is after the second.");
      if (from) search.from = from;
      if (to) search.to = to;
    }
    searches.push(search);
  });
  return { searches, errors };
}

// The 12 shared searches, then your own (kept in tests/results, never uploaded).
function loadSearches(resultsDir) {
  const shared = JSON.parse(fs.readFileSync(path.join(__dirname, "ranking-searches.json"), "utf8"));
  let mine = { searches: [], errors: [] };
  try {
    mine = parseMySearches(fs.readFileSync(path.join(resultsDir, "my-searches.txt"), "utf8"));
  } catch (err) {
    if (err.code !== "ENOENT") mine.errors.push("tests/results/my-searches.txt is there but couldn't be opened.");
  }
  const seen = new Set();
  const searches = [...shared, ...mine.searches].filter((s) => !seen.has(searchKey(s)) && seen.add(searchKey(s)));
  return { searches, errors: mine.errors };
}

// ---------- The saved file (tests/results/judgments.json) ----------
// verdicts: for each search, link -> verdict. Shared by all runs, so a result
//           you already judged isn't asked about again.
// runs:     for each run ("before", "after") and search: which links were in
//           the top 10, the counts for results whose link can't be saved, and
//           which archives were missing.

const savedFile = (resultsDir) => path.join(resultsDir, "judgments.json");

function loadData(resultsDir) {
  try {
    return JSON.parse(fs.readFileSync(savedFile(resultsDir), "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return { verdicts: {}, runs: {} };
    // Never carry on and overwrite a damaged file: that would lose your work.
    throw new Error(`Couldn't read ${savedFile(resultsDir)}. Move it somewhere safe, then try again.`);
  }
}

function saveData(resultsDir, data) {
  fs.mkdirSync(resultsDir, { recursive: true });
  // Write a new file, then swap it in, so stopping mid-save can't damage it.
  const temporary = savedFile(resultsDir) + ".new";
  fs.writeFileSync(temporary, JSON.stringify(data, null, 2));
  fs.renameSync(temporary, savedFile(resultsDir));
}

// Which archives did the site's answer say were missing? Only the archives'
// names are kept.
function missingArchives(answer) {
  const names = new Set((answer.stillComing || []).map((s) => s.source));
  const late = new Set((answer.stillComing || []).map((s) => s.message));
  for (const message of answer.problems || []) {
    if (late.has(message)) continue;
    const found = /books and newspapers/i.test(message)
      ? "Library of Congress books and newspapers"
      : ["DPLA", "Library of Congress", "Europeana", "National Archives"].find((n) => message.includes(n));
    names.add(found || "an archive");
  }
  return [...names];
}

// The site's answer, cut down to the top 10 and only what the page shows.
// This is held in memory only. Earlier verdicts are filled in by link.
function topResults(data, search, answer) {
  const known = data.verdicts[searchKey(search)] || {};
  return (answer.results || []).slice(0, TOP).map((r) => {
    const item = {
      title: String(r.title || "Untitled"),
      date: r.date ? String(r.date) : "",
      type: r.type ? String(r.type) : "",
      institution: r.institution ? String(r.institution) : "",
      source: String(r.source || ""),
      thumbnail: webAddress(r.thumbnail),
      link: webAddress(r.link),
      passage: Array.isArray(r.passage) ? r.passage.join("") : "", // the lines of a newspaper page
    };
    item.verdict = (canSave(item) && known[item.link]) || null;
    return item;
  });
}

// Write down one run's top 10 for one search. `items` is the list in memory;
// only links (where allowed) and counts go into the run. (judge.js adds each
// verdict to data.verdicts as you give it.)
function record(data, run, search, items, about) {
  const key = searchKey(search);
  const entry = {
    total: items.length,
    links: [],
    countsOnly: { good: 0, okay: 0, offtopic: 0 },
    missing: about.missing,
    asked: about.asked,
    fetched: about.fetched,
  };
  for (const item of items) {
    if (canSave(item)) {
      entry.links.push(item.link);
    } else if (item.verdict) {
      entry.countsOnly[item.verdict] += 1;
    }
  }
  (data.runs[run] ||= {})[key] = entry;
}

// ---------- Scores ----------

// One search in one run: { score, judged, total, final, missing, asked },
// or null if that run hasn't reached the search.
function scoreSearch(data, run, search) {
  const key = searchKey(search);
  const entry = data.runs[run]?.[key];
  if (!entry) return null;
  const known = data.verdicts[key] || {};
  const verdicts = entry.links.map((link) => known[link]).filter(Boolean);
  for (const [verdict, count] of Object.entries(entry.countsOnly)) {
    for (let i = 0; i < count; i++) verdicts.push(verdict);
  }
  const sum = verdicts.reduce((total, v) => total + POINTS[v], 0);
  const final = verdicts.length === entry.total;
  // No results at all is a finished search that scores zero.
  const score = entry.total === 0 ? 0 : verdicts.length ? sum / verdicts.length : null;
  return { score, judged: verdicts.length, total: entry.total, final, missing: entry.missing, asked: entry.asked };
}

const average = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);

// Two runs side by side. A search counts as better or worse only when both
// runs are fully judged and neither was missing an archive.
function compareRuns(data, searches, runA, runB) {
  const rows = searches.map((search) => {
    const a = scoreSearch(data, runA, search);
    const b = scoreSearch(data, runB, search);
    const unfair = [];
    for (const [name, r] of [[runA, a], [runB, b]]) {
      if (r?.missing.length) unfair.push(`"${name}" was missing: ${r.missing.join(", ")}`);
    }
    if (a && b && [...a.asked].sort().join() !== [...b.asked].sort().join()) {
      unfair.push("the two runs did not ask the same archives");
    }
    const finished = Boolean(a?.final && b?.final);
    const change = finished ? b.score - a.score : null;
    const verdict = !finished ? "not finished" : unfair.length ? "not a fair comparison"
      : change > 0.001 ? "better" : change < -0.001 ? "worse" : "same";
    return { search, a, b, change, unfair, verdict };
  });
  const overall = (side) => {
    const done = rows.map((row) => row[side]).filter((r) => r?.final);
    return { score: average(done.map((r) => r.score)), done: done.length, of: rows.length, final: done.length === rows.length };
  };
  const fair = rows.filter((row) => ["better", "worse", "same"].includes(row.verdict));
  return {
    rows,
    a: overall("a"),
    b: overall("b"),
    fair: {
      count: fair.length,
      a: average(fair.map((row) => row.a.score)),
      b: average(fair.map((row) => row.b.score)),
    },
  };
}

module.exports = {
  POINTS, TOP, canSave, searchKey, parseMySearches, loadSearches, loadData, saveData,
  missingArchives, topResults, record, scoreSearch, compareRuns,
};
