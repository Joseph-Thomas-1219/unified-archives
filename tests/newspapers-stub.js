// tests/newspapers-stub.js — stands in for the archives in newspapers-check.js,
// so nothing is asked of the real ones. Loaded with `node --require` before
// server.js; it replaces fetch with made-up, hand-written answers.
// Each Library of Congress request is noted in the server's output.
// Search words change the answers: "failing" makes books and newspapers fail,
// "halfway" makes only newspapers fail,
// "nothing" finds nothing anywhere, "slowly" makes books and newspapers slow,
// "wordless" makes the newspaper pages' text service fail.

// The signal SIGUSR2 moves the server's clock forward 61 seconds, so the check
// doesn't have to wait out the Library's one-minute limit.
const realNow = Date.now;
let clockAhead = 0;
Date.now = () => realNow() + clockAhead;
process.on("SIGUSR2", () => { clockAhead += 61000; });

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });

global.fetch = async (input) => {
  const url = new URL(String(input));
  const words = url.searchParams.get("q") || "";
  // The Library's text service: the lines around the words, for each page asked.
  if (url.hostname === "tile.loc.gov") {
    const pages = url.searchParams.getAll("segment");
    console.log(`TEXT-REQUEST ${Date.now()} ${pages.length} ${words}`);
    if (words.includes("wordless")) return reply({}, 500);
    const line = `... Made-up news: the [[tag]]${words}[[/tag]] was seen <img src=x onerror=alert(1)> by a\nlarge crowd near the town hall. ...`;
    return reply(Object.fromEntries(pages.map((page) => [page, { relevant_snippet: line, searchTerms: { [words]: [[1, 2, 3, 4], [5, 6, 7, 8]] } }])));
  }
  if (url.hostname !== "www.loc.gov") return reply({ count: 0, docs: [] });

  const format = url.pathname.replace(/\//g, "");
  console.log(`LOC-REQUEST ${Date.now()} ${format} ${words}`);
  const slow = format === "books" || format === "newspapers";
  if (slow) await pause(words.includes("slowly") ? 12000 : 1500);
  if (slow && words.includes("failing")) return reply({}, 503);
  if (format === "newspapers" && words.includes("halfway")) return reply({}, 503); // only one of the two fails
  if (words.includes("nothing")) return reply({ results: [], pagination: { of: 0 } });
  // Like the real ones, a book, a newspaper and a manuscript folder all have pages inside.
  const kind = { books: "book", newspapers: "newspaper", manuscripts: "manuscript/mixed material", maps: "map" }[format] || "photo, print, drawing";
  const page = format === "newspapers"
    ? { word_coordinates_url: `https://tile.loc.gov/text-services/word-coordinates-service?format=alto_xml&segment=%2Fservice%2Fndnp%2Fmade-up%2F${words}.xml&q=${words}` }
    : {};
  return reply({
    results: [{ ...page, original_format: [kind], hassegments: true, resources: [{ files: 120 }], id: `https://www.loc.gov/item/${format}-${words}/`, title: format === "newspapers" ? "Made-up newspaper page" : `Made-up ${words} item from ${format}`, date: "1920" }],
    pagination: { of: 1 },
  });
};
