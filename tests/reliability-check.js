// tests/reliability-check.js — what visitors get when an archive is slow,
// fails or sends something odd.
//
// Usage:  node tests/reliability-check.js      (takes about 10 seconds)
// Starts the real server with made-up archives (test-site.js), so it needs no
// internet and no keys. Prints pass/fail for each check and exits with an
// error code if any check fails.

const { startSite, pause, library, libraryParts, nationalArchives } = require("./test-site");

let failures = 0;
function check(name, ok) {
  if (!ok) failures += 1;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}`);
}
const from = (list, source) => list.results.filter((r) => r.source === source).length;
const lateNames = (list) => list.stillComing.map((s) => s.source).join();

// The first list comes from the quick archives; the whole list follows.
async function firstList(site) {
  const slow = await site.counting(() => site.getLines("/api/search?q=slowlibrary&early=1"));
  const { lines, compressed } = slow.result;
  check(`a slow Library: the answer comes in two parts (${lines.length})`, lines.length === 2);
  const [first, whole] = lines;
  check(`the first list doesn't wait for the Library (${first.ms} ms, then ${whole.ms} ms)`, first.ms < 1000 && whole.ms >= 2000);
  check("it has the other archives' results", from(first.data, "DPLA") > 0 && from(first.data, "Europeana") > 0 && from(first.data, "National Archives") > 0);
  check("and says the Library is still coming", lateNames(first.data) === "Library of Congress" && /still searching/.test(first.data.stillComing[0].message));
  check("the whole list has the Library's results, and nothing is still coming", from(whole.data, "Library of Congress") > 0 && lateNames(whole.data) === "");
  check(`each archive is asked only once, the National Archives too (${slow.asked.length} requests)`,
    nationalArchives(slow.asked).length === 1 && library(slow.asked).length === 3);
  check("the answer is compressed", compressed === "gzip");

  const again = await site.getLines("/api/search?q=slowlibrary&early=1");
  check("with the Library's answer saved, there is one ordinary answer", again.lines.length === 1 && /application\/json/.test(again.type));
  check("the whole list is the same as an ordinary answer's", JSON.stringify(again.lines[0].data.results) === JSON.stringify(whole.data.results));

  const plain = await site.getLines("/api/search?q=slowlibrary+again");
  check("without early=1, there is only the whole list", plain.lines.length === 1 && from(plain.lines[0].data, "Library of Congress") > 0);

  const only = await site.getLines("/api/search?q=onlylibrary+slowlibrary&early=1");
  check("when nobody else has results, the page isn't sent an empty first list", only.lines.length === 1 && from(only.lines[0].data, "Library of Congress") > 0);

  const bad = await site.get("/api/search?q=&early=1");
  check("a search that can't run still gets its error message", bad.status === 400 && Boolean(bad.data.error));
}

async function slowQuickArchive(site) {
  const { lines } = await site.getLines("/api/search?q=slownara&early=1");
  check(`one of the quick archives is slow: the first list comes after 5 seconds without it (${lines[0].ms} ms)`,
    lines.length === 2 && lines[0].ms > 4500 && lines[0].ms < 6000 && lateNames(lines[0].data) === "National Archives");
  check("and the whole list has it", from(lines[1].data, "National Archives") > 0);
}

// The Library is given up to 60 seconds. (This part runs 10 times faster.)
async function patience(site) {
  const { lines } = await site.getLines("/api/search?q=library40&early=1");
  check("a Library that takes 40 seconds is still waited for", lines.length === 2 && from(lines[1].data, "Library of Congress") > 0);
  const stuck = await site.getLines("/api/search?q=libraryhangs&early=1");
  const last = stuck.lines[1];
  check(`one that never answers doesn't hold the page for more than 75 seconds (${last.ms / 100} s)`, last.ms > 6000 && last.ms < 8000);
  check("and the page is told the site keeps trying", lateNames(last.data) === "Library of Congress" && /keep trying/.test(last.data.stillComing[0].message));
}

// One small fault doesn't cost an archive's other results.
async function smallFaults(site) {
  const shown = (list, source) => list.results.filter((r) => r.source === source).reduce((n, r) => n + 1 + (r.similarCount || 0), 0);
  for (const years of ["", "&from=1900&to=1920"]) {
    const odd = await site.search("oddrecords", years);
    const counts = ["DPLA", "Library of Congress", "Europeana", "National Archives"].map((source) => `${source} ${shown(odd, source)}`);
    check(`odd records${years ? " in a search with years" : ""}: every archive's good ones are still shown (${counts.join(", ")})`,
      odd.problems.length === 0 && shown(odd, "DPLA") >= 8 && shown(odd, "Library of Congress") === 27 && // with the 3 whose "part of" is text, not a list
     
      shown(odd, "Europeana") >= 8 && shown(odd, "National Archives") >= 8);
  }
  check("skipped records are noted in the log", /skipped \d records? that couldn't be read/.test(site.log()));

  const photos = await site.search("photosfail");
  check(`part of the Library fails: the rest is shown (${shown(photos, "Library of Congress")})`, shown(photos, "Library of Congress") === 20);
  check("and the page says what is missing", photos.notes.some((n) => /Library of Congress's photos didn't come through/.test(n)));

  const page = await site.search("pagefails", "&from=1900&to=1920");
  check(`one page of Europeana fails: the others are shown (${shown(page, "Europeana")})`, shown(page, "Europeana") === 40);
  check("and the page says some may be missing", page.problems.length === 0 && page.notes.some((n) => /Part of Europeana's results/.test(n)));
}

// When a part of the Library fails, only that part is asked for again.
// (This part runs 10 times faster: the second try comes after 3 seconds, not 30.)
async function onlyTheMissingPart(site) {
  const books = async (words) => (await site.get(`/api/search-status?q=${words}`)).data.sources.find((s) => s.partOf);
  const until = async (words, done) => {
    for (let i = 0; i < 100 && !done(await books(words)); i++) await pause(100);
    return books(words);
  };
  const ask = (words) => site.get(`/api/search-newspapers?q=${words}`);

  let step = await site.counting(async () => { await ask("newspapersfail-once"); return until("newspapersfail-once", (b) => b.state === "ready"); });
  check(`the newspapers fail: the books are ready at once, and the newspapers are being tried again (${step.asked.length ? libraryParts(step.asked) : ""})`,
    step.result.rest === "searching" && libraryParts(step.asked) === "books,newspapers");
  let list = await site.search("newspapersfail-once");
  check("the list has the books and says what is missing", list.booksMissing === "newspapers" && list.results.some((r) => r.type === "Book") && !list.results.some((r) => r.type === "Newspaper"));
  step = await site.counting(() => until("newspapersfail-once", (b) => b.rest !== "searching"));
  check(`the second try asks only for the newspapers (${libraryParts(step.asked)})`, libraryParts(step.asked) === "newspapers" && !step.result.rest);
  step = await site.counting(() => site.search("newspapersfail-once"));
  list = step.result;
  check("then the list has both, and nothing is missing", list.booksMissing === null && ["Book", "Newspaper"].every((type) => list.results.some((r) => r.type === type)));
  check("with no new Library requests", library(step.asked).length === 0);

  await ask("newspapersfail");
  await until("newspapersfail", (b) => b.state === "ready" && b.rest === "missing");
  check("the second try fails too: the books stay, and it stops there", (await books("newspapersfail")).rest === "missing");
  step = await site.counting(async () => { await ask("newspapersfail"); return until("newspapersfail", (b) => b.rest === "missing"); });
  check(`asking again right away works, and asks only for the newspapers (${libraryParts(step.asked)})`, libraryParts(step.asked) === "newspapers");

  await site.moveClock(61000); // past the 15-a-minute limit
  step = await site.counting(() => site.search("photosfail-once"));
  check("the photos fail in an ordinary search: the page says so", step.result.notes.some((n) => /photos didn't come through/.test(n)));
  step = await site.counting(() => pause(4500));
  check(`they are asked for once more, alone (${libraryParts(step.asked)})`, libraryParts(step.asked) === "photos");
  step = await site.counting(() => site.search("photosfail-once"));
  check("the same search then has them, with no new Library requests", step.result.notes.length === 0 && step.result.results.some((r) => r.type === "Image" && r.source === "Library of Congress") && library(step.asked).length === 0);
}

// Each part has its own server, so they can run at the same time.
const PARTS = [
  [firstList, 3171],
  [slowQuickArchive, 3172],
  [smallFaults, 3174],
  [onlyTheMissingPart, 3175, { TEST_SPEED: "10" }],
  [patience, 3173, { TEST_SPEED: "10" }],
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
