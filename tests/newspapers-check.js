// tests/newspapers-check.js — the Library of Congress's books and newspapers
// are searched only when asked for, and the site keeps to its limits.
//
// Usage:  node tests/newspapers-check.js      (takes about 20 seconds)
// Starts the real server with made-up archives (newspapers-stub.js), so it
// needs no internet and no keys. Prints pass/fail for each check and exits
// with an error code if any check fails.

const { spawn } = require("child_process");
const path = require("path");

const PORT = 3198;
const BASE = `http://127.0.0.1:${PORT}`;

let failures = 0;
function check(name, ok) {
  if (!ok) failures += 1;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}`);
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const requests = []; // every Library request: { time, format }
const textRequests = []; // the search words of every request for newspaper passages

async function get(address) {
  const response = await fetch(BASE + address);
  return { status: response.status, body: await response.json() };
}
const search = (words) => get(`/api/search?q=${words}`);
const ask = (words) => get(`/api/search-newspapers?q=${words}`);

async function booksState(words) {
  const { body } = await get(`/api/search-status?q=${words}`);
  return body.sources.find((s) => s.partOf);
}
async function waitForBooks(words) {
  let books = await booksState(words);
  while (books.state === "searching") {
    await pause(500);
    books = await booksState(words);
  }
  return books;
}

// How many Library requests an action makes.
async function counting(action) {
  const before = requests.length;
  const answer = await action();
  await pause(300); // let the server's output arrive
  return { answer, made: requests.slice(before).map((r) => r.format) };
}

async function run(server) {
  let step = await counting(() => search("alpha-beta"));
  let data = step.answer.body;
  check(`an ordinary search makes 3 Library requests: ${step.made}`, step.made.length === 3 && !step.made.includes("books") && !step.made.includes("newspapers"));
  check("it says books and newspapers aren't in the list", data.booksAndNewspapers === false);
  check("and doesn't call that a problem or still coming", data.problems.length === 0 && data.stillComing.length === 0);
  check("status: books and newspapers idle", (await booksState("alpha-beta")).state === "idle");

  step = await counting(async () => {
    const answers = await Promise.all([ask("alpha-beta"), ask("alpha-beta")]);
    await waitForBooks("alpha-beta");
    return answers;
  });
  check("two clicks at once are both told it's searching", step.answer.every((a) => a.status === 200 && a.body.state === "searching"));
  check(`and share 2 requests: ${step.made}`, step.made.length === 2);

  step = await counting(() => search("alpha-beta"));
  data = step.answer.body;
  check("the same search now includes them", data.booksAndNewspapers === true && data.results.some((r) => r.sourcePart));
  check("with no new requests", step.made.length === 0);
  const page = data.results.find((r) => r.type === "Newspaper");
  check("a newspaper page comes with the lines around the search words", page?.passage?.[1] === "alpha-beta" && page.passage[0].endsWith("the "));
  check("those lines reach the ranking: the page is a strong match, though its title lacks the words", page?.tier === "strong");
  check("only newspaper pages have them", data.results.filter((r) => r.passage).length === 1);
  check(`they were asked for once: ${textRequests}`, textRequests.join() === "alpha-beta");
  check("what the server keeps for ranking isn't sent", !data.results.some((r) => "pageFile" in r || "pageMatch" in r));
  const folders = data.results.filter((r) => r.isFolder).map((r) => r.type);
  check(`only manuscripts are marked as folders, not books or newspapers: ${folders}`, folders.join() === "Manuscript");
  step = await counting(() => ask("alpha-beta"));
  check("asking again is ready at once, with no new requests", step.answer.body.state === "ready" && step.made.length === 0);

  step = await counting(() => ask(""));
  check("an empty search is refused", step.answer.status === 400 && step.made.length === 0);
  step = await counting(() => get("/api/search-newspapers?q=alpha-beta&from=19"));
  check("a bad year is refused", step.answer.status === 400 && step.made.length === 0);

  step = await counting(async () => {
    await search("failing");
    await ask("failing");
    return waitForBooks("failing");
  });
  check(`a failure is reported as failed: ${step.answer.state}`, step.answer.state === "failed");
  check(`with no automatic second try: ${step.made.length} requests`, step.made.length === 5);

  step = await counting(() => search("wordless")); // 13 used
  step = await counting(async () => {
    const answer = await ask("wordless");
    await waitForBooks("wordless");
    return answer;
  });
  check("the last 2 places in the minute can be used by the button", step.answer.status === 200 && step.made.length === 2);
  // Made-up search "wordless": the text service fails (newspapers-stub.js).
  const wordless = (await search("wordless")).body.results.find((r) => r.type === "Newspaper");
  check("without its lines, a newspaper page is still shown", textRequests.includes("wordless") && wordless && !wordless.passage);
  step = await counting(() => ask("gamma"));
  check(`past 15 a minute, the button says busy: "${step.answer.body.error}"`, step.answer.status === 503 && /busy/.test(step.answer.body.error) && step.made.length === 0);

  // The per-visitor limit (120 in 10 minutes). Searches still count while the
  // Library is busy, since the other archives are asked.
  let refused = 0;
  for (let i = 0; i < 120; i++) {
    if ((await search(`filler${i}`)).status === 429) refused += 1;
  }
  check(`the visitor reaches the search limit (${refused} refused)`, refused > 0);

  server.kill("SIGUSR2"); // moves its clock past the Library's minute (newspapers-stub.js)
  await pause(300);
  step = await counting(() => ask("delta"));
  check("over the limit, a button click that would reach the Library is refused", step.answer.status === 429 && step.made.length === 0);
  step = await counting(() => ask("alpha-beta"));
  check("one that is already saved is still allowed", step.answer.body.state === "ready");
  step = await counting(() => search("failing"));
  check("a fully saved search without books and newspapers doesn't count", step.answer.status === 200 && step.made.length === 0);

  for (let i = 0; i < 6; i++) server.kill("SIGUSR2") && (await pause(50)); // six minutes later
  step = await counting(() => search("wordless"));
  check("pages without their lines are still saved six minutes later", step.answer.body.booksAndNewspapers === true && step.made.length === 0);

  const busiest = Math.max(...requests.map((r) => requests.filter((o) => o.time >= r.time && o.time < r.time + 60000).length));
  check(`never more than 15 Library requests in a minute (busiest: ${busiest})`, busiest <= 15);
}

async function main() {
  const server = spawn(process.execPath, ["--require", path.join(__dirname, "newspapers-stub.js"), path.join(__dirname, "..", "server.js")], {
    env: { PATH: process.env.PATH, PORT: String(PORT), DPLA_API_KEY: "made-up" },
    stdio: ["ignore", "pipe", "ignore"],
  });
  let started = false;
  server.stdout.on("data", (chunk) => {
    for (const line of String(chunk).split("\n")) {
      const [mark, time, format] = line.split(" ");
      if (mark === "TEXT-REQUEST") textRequests.push(line.split(" ")[3]);
      if (mark === "LOC-REQUEST") requests.push({ time: Number(time), format });
      if (line.includes("Search site running")) started = true;
    }
  });
  try {
    for (let i = 0; i < 50 && !started; i++) await pause(100);
    if (!started) throw new Error(`the server didn't start (is port ${PORT} in use?)`);
    await run(server);
  } catch (err) {
    check(`the checks ran to the end (${err.message})`, false);
  } finally {
    server.kill();
  }
  console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main();
