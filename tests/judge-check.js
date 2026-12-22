// tests/judge-check.js — checks of the ranking check (judge.js, judge-lib.js).
//
// Usage:  node tests/judge-check.js
// Needs no internet and no running site: it starts a tiny pretend site with
// hand-written results. Prints pass/fail and exits with an error if any fail.

const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const lib = require("./judge-lib");
const { createJudge } = require("./judge");
const { line, NOT_SAVED } = require("./relevance-check");

let failures = 0;
function check(name, ok) {
  if (!ok) failures += 1;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}`);
}

// ---------- Reading my-searches.txt ----------
const read = lib.parseMySearches("\uFEFF# a note\n\ngold rush letters | 1848-1860\r\nvolador\nflu | 1918\nwar | 1914–\nwar 2 | -1918\n" +
  "bad | 18-1860\n| 1900-1910\nx | 1920-1910\ny | 1 | 2\nz | 1910 1920\n");
check("good lines are read", read.searches.length === 5);
check("range", read.searches[0].q === "gold rush letters" && read.searches[0].from === 1848 && read.searches[0].to === 1860);
check("no range", !read.searches[1].from && !read.searches[1].to);
check("one year", read.searches[2].from === 1918 && read.searches[2].to === 1918);
check("open ends", read.searches[3].from === 1914 && !read.searches[3].to && !read.searches[4].from && read.searches[4].to === 1918);
check("each bad line is named by number", read.errors.length === 5 && [8, 9, 10, 11, 12].every((n, i) => read.errors[i].startsWith(`Line ${n} `)));
const shared = require("./ranking-searches.json");
check("12 shared searches, each with a goal", shared.length === 12 && shared.every((s) => s.q && s.goal));

// ---------- Scores ----------
const search = { q: "test" };
const data = { verdicts: {}, runs: {} };
const item = (source, link, verdict) => ({ source, link, verdict });
const about = { missing: [], asked: ["DPLA"], fetched: "now" };
data.verdicts["test||"] = { "https://a": "good", "https://b": "okay" };
lib.record(data, "before", search, [item("DPLA", "https://a"), item("Europeana", "https://b"), item("National Archives", "https://n", "offtopic")], about);
let score = lib.scoreSearch(data, "before", search);
check("Good 1, Okay 0.5, Off-topic 0, averaged", score.final && score.score === 0.5);
lib.record(data, "after", search, [item("DPLA", "https://a"), item("DPLA", "https://new")], about);
score = lib.scoreSearch(data, "after", search);
check("unjudged results mean not final", !score.final && score.judged === 1 && score.total === 2);
check("unfinished search is not called better", lib.compareRuns(data, [search], "before", "after").rows[0].verdict === "not finished");
data.verdicts["test||"]["https://new"] = "good";
let compared = lib.compareRuns(data, [search], "before", "after");
check("better", compared.rows[0].verdict === "better" && compared.fair.count === 1 && compared.b.score === 1);
check("worse the other way", lib.compareRuns(data, [search], "after", "before").rows[0].verdict === "worse");
data.runs.after["test||"].missing = ["Europeana"];
compared = lib.compareRuns(data, [search], "before", "after");
check("missing archive: not a fair comparison", compared.rows[0].verdict === "not a fair comparison" && compared.fair.count === 0);
check("search not reached: overall not final", !lib.compareRuns(data, [search, { q: "other" }], "before", "after").a.final);
check("missing archives are named", lib.missingArchives({
  stillComing: [{ source: "Europeana", message: "late" }],
  problems: ["late", "The National Archives is left out of searches for today.", "The Library of Congress's books and newspapers were left out of this search."],
}).join() === "Europeana,National Archives,Library of Congress books and newspapers");

// ---------- What gets written to disk ----------
// Every field of this made-up National Archives record is a recognizable word.
const secret = {
  title: "ZZTITLE", date: "ZZDATE", type: "ZZTYPE", institution: "ZZINSTITUTION", source: "National Archives",
  thumbnail: "https://zz.example/ZZTHUMB", link: "https://catalog.archives.gov/id/987654321",
  description: "ZZDESCRIPTION", rights: "ZZRIGHTS", subjects: ["ZZSUBJECT"], places: ["ZZPLACE"],
  collection: "ZZCOLLECTION", fromLine: "ZZFROMLINE", similarLink: "https://zz.example/ZZSIMILAR",
};
const open = { title: "Open title", date: "1918", source: "DPLA", link: "https://example.org/1", thumbnail: "javascript:alert(1)" };

// Every byte of every file under a folder.
const everything = (folder) => fs.readdirSync(folder, { recursive: true })
  .map((name) => path.join(folder, name)).filter((file) => fs.statSync(file).isFile())
  .map((file) => file + fs.readFileSync(file, "utf8")).join("\n");
const leaks = (text) => /ZZ|987654321|catalog\.archives/i.test(text);

const listen = (server) => new Promise((done) => server.listen(0, "127.0.0.1", () => done(`http://127.0.0.1:${server.address().port}`)));

async function main() {
  const asked = [];
  const site = http.createServer((req, res) => {
    asked.push(Date.now());
    const late = asked.length === 1; // the first answer is still waiting for one archive
    res.end(JSON.stringify({
      results: [secret, open],
      sources: ["DPLA", "National Archives"],
      stillComing: late ? [{ source: "Europeana", message: "late" }] : [],
      problems: late ? ["late"] : [],
    }));
  });
  const siteUrl = await listen(site);
  const resultsDir = fs.mkdtempSync(path.join(os.tmpdir(), "judge-check-"));
  const gapMs = 60;
  let judge = createJudge({ site: siteUrl, run: "before", resultsDir, gapMs });
  let url = await listen(judge);
  const get = async (address) => (await fetch(url + address)).json();
  const post = (body, type = "application/json") =>
    fetch(`${url}/verdict`, { method: "POST", headers: { "Content-Type": type }, body: JSON.stringify(body) });

  let shown = await get("/search?n=0");
  check("the page gets the results", shown.items?.[0].title === "ZZTITLE");
  check("only web addresses are passed on", shown.items[1].thumbnail === null);
  check("a late archive is asked about again, after the gap", asked.length === 2 && asked[1] - asked[0] >= gapMs - 5);
  check("fetching writes nothing from the National Archives", !leaks(everything(resultsDir)));
  await post({ n: 0, id: shown.id, i: 0, verdict: "good" });
  await post({ n: 0, id: shown.id, i: 1, verdict: "okay" });
  const written = everything(resultsDir);
  check("after its verdict, no National Archives field is on disk", !leaks(written));
  check("no other archive's title or date either", !written.includes("Open title") && !written.includes("1918\""));
  check("the other archive's link and verdict are saved", written.includes('"https://example.org/1": "okay"'));
  const saved = lib.loadData(resultsDir);
  const entry = saved.runs.before[lib.searchKey(shared[0])];
  check("only a count for the National Archives", entry.countsOnly.good === 1 && entry.links.join() === open.link);
  await post({ n: 0, id: shown.id, i: 0, verdict: "offtopic" });
  check("changing a verdict doesn't count it twice",
    JSON.stringify(lib.loadData(resultsDir).runs.before[lib.searchKey(shared[0])].countsOnly) === '{"good":0,"okay":0,"offtopic":1}');
  check("made-up verdicts are refused", (await post({ n: 0, id: shown.id, i: 0, verdict: "toString" })).status === 409);
  check("other websites' kind of request is refused", (await post({}, "text/plain")).status === 404);
  const before = asked.length;
  await get("/search?n=0");
  check("going back doesn't ask the site again", asked.length === before);

  // Stop, and start a later run.
  judge.close();
  judge = createJudge({ site: siteUrl, run: "after", resultsDir, gapMs });
  url = await listen(judge);
  shown = await get("/search?n=0");
  check("a saved link keeps its verdict in a later run", shown.items[1].verdict === "okay");
  check("National Archives results are judged again", shown.items[0].verdict === null);
  const scores = await get("/score-data?a=before&b=after");
  check("scoreboard marks the unfinished run", scores.rows[0].a.final && !scores.rows[0].b.final);
  check("nothing from the National Archives after two runs", !leaks(everything(resultsDir)));

  // Restarting on a finished search doesn't fetch (or wipe) it.
  judge.close();
  judge = createJudge({ site: siteUrl, run: "before", resultsDir, gapMs });
  url = await listen(judge);
  const count = asked.length;
  check("a finished search isn't fetched again", (await get("/search?n=0")).finished?.score === 0.25 && asked.length === count);
  judge.close();
  site.close();
  fs.rmSync(resultsDir, { recursive: true });

  // The older script's text file.
  const text = line(3, secret);
  check("relevance-check writes only a placeholder", text === ` 3. ${NOT_SAVED}` && !leaks(text));
  check("relevance-check still writes other results", line(1, open).includes("Open title"));

  console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main();
