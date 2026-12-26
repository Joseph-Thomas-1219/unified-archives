// tests/exports-check.js — citations, the Zotero file (.ris) and the
// spreadsheet (.csv).
//
// Usage:  node tests/exports-check.js
// Runs the page's own code (cut out of public/index.html), so it needs no
// internet, browser or running site. Prints pass/fail for each check and
// exits with an error code if any check fails.

const fs = require("fs");
const path = require("path");

let failures = 0;
function check(name, ok) {
  if (!ok) failures += 1;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}`);
}

const page = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");

// The page's code from one piece of text up to another.
function cut(from, to) {
  const start = page.indexOf(from);
  const end = page.indexOf(to, start);
  if (start < 0 || end < 0) throw new Error(`"${start < 0 ? from : to}" isn't in index.html any more; update this check`);
  return page.slice(start, end);
}
// One whole function (its last line is a } at the same depth).
const cutFunction = (name) => cut(`    function ${name}(`, "\n    }\n") + "\n    }\n";

const { citationText, citationHTML, toRIS, toCSV } = new Function(
  cutFunction(page.includes("function readableDate(") ? "readableDate" : "tidyDate") +
  cut("const ITALIC_TYPES", "    // Put a citation into an element") +
  cut("const RIS_TYPES", 'document.getElementById("export-ris")') +
  cutFunction("niceCase") +
  "return { citationText, citationHTML, toRIS, toCSV };"
)();

const photo = {
  title: "Breaker boys : a portrait", citationCreators: ["Hine, Lewis"], creators: ["Lewis Hine"], date: "1911-01-05", type: "Image",
  institution: "Library of Congress", collection: "Child Labor Collection", source: "Library of Congress",
  link: "https://www.loc.gov/item/1/", rights: "No known restrictions", subjects: ["coal miners"], places: ["Pittston"],
  languages: ["English"], description: "Boys\nat work", savedAt: "2026-12-01T18:00:00.000Z",
};
const odd = { ...photo, title: "Tom & Jerry <img src=x onerror=alert(1)>", type: "Book", link: "https://example.org/?a=1&b=2" };

// ---------- Citations ----------
check("a citation in full", citationText(photo, photo.savedAt) ===
  "Hine, Lewis. “Breaker boys: a portrait.” January 5, 1911. Child Labor Collection. Library of Congress. https://www.loc.gov/item/1/. Accessed December 1, 2026.");
check("an undated item doesn't claim a date", !citationText({ ...photo, undated: true }, photo.savedAt).includes("1911"));
check("DPLA is named when an item came through it", citationText({ ...photo, source: "DPLA" }, photo.savedAt).includes("Digital Public Library of America."));
const html = citationHTML(odd, odd.savedAt);
check("a book's title is in italics", html.includes("<i>Tom"));
check("archive text can't add its own HTML to a copied citation", !html.includes("<img") && html.includes("&lt;img") && html.includes("Tom &amp; Jerry"));

// ---------- The Zotero file ----------
const ris = toRIS([photo, { ...photo, type: "Newspaper" }]).split("\r\n");
const has = (line) => ris.includes(line);
check("Zotero: every record starts and ends properly", ris.filter((l) => l.startsWith("TY  - ")).length === 2 && ris.filter((l) => l === "ER  - ").length === 2);
check("Zotero: title, author, date and link", has("TI  - Breaker boys : a portrait") && has("AU  - Hine, Lewis") && has("DA  - 1911-01-05") && has("UR  - https://www.loc.gov/item/1/"));
check("Zotero: archive, collection, catalog and access date", has("DB  - Library of Congress") && has("AV  - Child Labor Collection") && has("DP  - Library of Congress") && has("Y2  - 2026/12/01"));
check("Zotero: types", has("TY  - ART") && has("TY  - NEWS"));
check("Zotero: subjects, and notes on one line", has("KW  - Coal Miners") && has("N1  - Boys at work | Place: Pittston | Rights: No known restrictions"));

// ---------- The spreadsheet ----------
const csv = toCSV([photo]);
check("spreadsheet: starts with the mark that keeps accents right in Excel", csv.startsWith("\uFEFF"));
check("spreadsheet: the columns", csv.slice(1).split("\r\n")[0] ===
  '"Citation","Title","Creator","Date","Type","Held by","Collection","Found via","Link","Rights","Subjects","Place","Language","Saved on"');
check("spreadsheet: the values", csv.includes('"Lewis Hine","1911-01-05","Image"') && csv.includes('"https://www.loc.gov/item/1/"') && csv.endsWith('"2026-12-01"'));
for (const start of ["=", "+", "-", "@", "\t"]) {
  const cell = toCSV([{ ...photo, title: `${start}SUM(A1)` }]);
  check(`spreadsheet: a title starting with ${JSON.stringify(start)} can't run as a formula`, cell.includes(`"'${start}SUM(A1)"`));
}
check('spreadsheet: quotation marks are doubled', toCSV([{ ...photo, title: 'The "Volador"' }]).includes('"The ""Volador"""'));

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
