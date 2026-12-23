// tests/passages-check.js — checks how newspaper passages are read (passages.js).
//
// Usage:  node tests/passages-check.js
// Needs no internet. The passages here are made up, in the Library's format.

const { pageFile, passageUrls, readPassage } = require("../passages");

let failures = 0;
function check(name, ok) {
  if (!ok) failures += 1;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}`);
}
const tag = (word) => `[[tag]]${word}[[/tag]]`;
const read = (snippet, searchTerms = {}) => readPassage({ relevant_snippet: snippet, searchTerms });
const matches = (pieces) => pieces.filter((_, i) => i % 2);

// ---------- Finding a page's text ----------
const address = (segment) => ({ word_coordinates_url: `https://tile.loc.gov/text-services/word-coordinates-service?format=alto_xml&segment=${encodeURIComponent(segment)}&q=x` });
check("reads the page's name from the Library's address", pageFile(address("/service/ndnp/dlc/batch_a_ver01/data/sn1/001/0402.xml")) === "/service/ndnp/dlc/batch_a_ver01/data/sn1/001/0402.xml");
check("no address: nothing", pageFile({}) === null && pageFile({ word_coordinates_url: "nonsense" }) === null);
check("an odd name is refused", pageFile(address("/service/../secret.xml")) === null && pageFile(address("https://example.com/a.xml")) === null);

// ---------- Asking ----------
const files = Array.from({ length: 12 }, (_, i) => `/service/p${i}.xml`);
const urls = passageUrls(files, "bonus & army");
check("asks for 5 pages at a time", urls.map((u) => u.searchParams.getAll("segment").length).join() === "5,5,2");
check("every page is asked for once", urls.flatMap((u) => u.searchParams.getAll("segment")).join() === files.join());
check("odd characters in a search stay in the search", urls[0].searchParams.get("q") === "bonus & army");
check("only the Library is asked", urls.every((u) => u.origin === "https://tile.loc.gov"));

// ---------- Reading ----------
let got = read(`... policemen and members of the ${tag("bonus")} ${tag("army")} were\ninjured. ...`, { bonus: [[1], [2]], army: [[1]] });
check("cuts the text into plain and matched pieces", JSON.stringify(got.passage) === JSON.stringify(["policemen and members of the ", "bonus", " ", "army", " were injured"]));
check("keeps the whole text and the counts for ranking", got.text === "policemen and members of the bonus army were injured" && got.counts.get("bonus") === 2);
check("no passage: nothing", readPassage(undefined) === null && readPassage({ height: "1" }) === null && read("no marks here") === null);
check("HTML in a page stays plain text", read(`<b>x</b> ${tag("army")} y`).passage[0] === "<b>x</b> ");

const filler = "word ".repeat(100);
got = read(`${tag("army")} ${filler}the ${tag("bonus")} ${tag("army")} marched ${filler}`);
check("a long passage is cut to about three lines", got.passage.join("").length <= 330 && got.text.length > 1000);
check("it keeps the part with the most different words", matches(got.passage).join() === "bonus,army");
check("and doesn't cut words in half", got.passage.join("").trim().split(" ").every((w) => ["word", "the", "bonus", "army", "marched"].includes(w)));
got = read(`${"x".repeat(900)} ${tag("army")} ${"y".repeat(900)}`);
check("a very long run without spaces still shows the match", matches(got.passage).join() === "army");

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
