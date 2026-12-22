// tests/relevance-check.js — compare search results before and after a change.
//
// Runs a fixed set of test searches through the local site (it must be running:
// `npm start`) and saves the top 15 results of each to a text file.
//
// Usage:   node tests/relevance-check.js before
//          node tests/relevance-check.js after
//          SITE=http://localhost:3102 node tests/relevance-check.js after
//            (to check a copy of the site running on another port)
// Output:  tests/results/before.txt (or after.txt)
//
// This is not part of the website; it only asks the site for results, like the
// web page does. It never sees or prints the API keys.

const fs = require("fs");
const path = require("path");

// The site to ask; http://localhost:3000 unless SITE is set.
const SITE = process.env.SITE || "http://localhost:3000";
const TOP = 15;

// The test searches from prompts/improve-relevance.md, and what good results look like.
const SEARCHES = [
  { q: "black panthers", goal: "Period (1966-1980) flyers, posters, clippings, recordings, trial photos on top; animals, ships, places at the bottom" },
  { q: "black panthers", from: 1965, to: 1975, goal: "Same, all within 1965-1975" },
  { q: "gold rush letters", goal: "Letters, diaries, accounts from the 1849-1850s Gold Rush first; novels and people named Gold or Rush lower" },
  { q: "suffrage parade", goal: "1910s parade photos and programs; every archive represented in the top 10" },
  { q: "volador", goal: "The ritual, the Mexico City market, Spanish-language newspapers all present; USS Volador grouped" },
  { q: "mexican revolution", goal: "Period (1910-1920) photos, newspapers, documents ahead of modern books" },
];

const SHORT = { "DPLA": "DPLA", "Library of Congress": "LoC ", "Europeana": "Eur " };

// The National Archives' terms forbid storing what its API returns, so none of
// those results' details go into the file.
const NOT_SAVED = "National Archives result (not saved, per its terms)";

function line(rank, item) {
  if (item.source === "National Archives") return `${String(rank).padStart(2)}. ${NOT_SAVED}`;
  const score = item.score != null ? ` [${item.tier || "?"} ${item.score.toFixed(1)}]` : "";
  const similar = item.similarCount ? ` (+${item.similarCount})` : "";
  return (
    `${String(rank).padStart(2)}. ${SHORT[item.source] || item.source} ` +
    `${(item.type || "-").padEnd(11)} ${(item.date || "").slice(0, 12).padEnd(12)} ` +
    `${item.title.slice(0, 70)}${similar} — ${(item.institution || "").slice(0, 35)}${score}`
  );
}

async function run(label) {
  const out = [`Relevance check: ${label} — ${new Date().toISOString()}`, ""];
  for (const s of SEARCHES) {
    const params = new URLSearchParams({ q: s.q });
    if (s.from) params.set("from", s.from);
    if (s.to) params.set("to", s.to);
    const started = Date.now();
    const response = await fetch(`${SITE}/api/search?${params}`);
    const data = await response.json();
    const seconds = ((Date.now() - started) / 1000).toFixed(1);

    const title = `"${s.q}"${s.from || s.to ? ` ${s.from || ""}-${s.to || ""}` : ""}`;
    out.push(`=== ${title}  (${seconds}s)`);
    out.push(`Goal: ${s.goal}`);
    if (data.error) {
      out.push(`ERROR: ${data.error}`, "");
      continue;
    }
    const top = data.results.slice(0, TOP);
    const bySource = {};
    for (const item of top) bySource[item.source] = (bySource[item.source] || 0) + 1;
    out.push(`Top ${TOP} by archive: ${JSON.stringify(bySource)} | total cards: ${data.results.length}`);
    if (data.period) out.push(`Core period worked out by the site: ${data.period.start}-${data.period.end}`);
    if (data.problems.length) out.push(`Problems: ${data.problems.join(" ")}`);
    top.forEach((item, i) => out.push(line(i + 1, item)));
    out.push("");
    console.log(`${title}: done in ${seconds}s`);
  }

  const file = path.join(__dirname, "results", `${label}.txt`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, out.join("\n"));
  console.log(`Saved ${path.relative(process.cwd(), file)}`);
}

module.exports = { line, NOT_SAVED }; // for judge-check.js

if (require.main === module) {
  run(process.argv[2] || "results").catch((err) => {
    console.error("Could not reach the site. Is it running (npm start)?", err.message);
    process.exit(1);
  });
}
