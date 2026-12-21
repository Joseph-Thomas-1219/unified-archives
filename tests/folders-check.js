// tests/folders-check.js — offline checks for file-code titles, long titles,
// newspaper page titles and ranking weak folders last. Made-up data only.
//
// Usage:  node tests/folders-check.js

const folders = require("../folders");
const relevance = require("../relevance");

let failures = 0;
function check(name, ok) {
  if (!ok) failures += 1;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}`);
}

// ---------- Titles that are only a file code ----------
for (const code of [
  "232-101 THRU 232-139 (1 of 4)",
  "760c.6215/681 THRU 760c.64/52",
  "232 General Section 1 THRU 232 General Section 22 (3 of 4)",
  "1923: File Numbers 12900 THRU 12999",
  "Number 423",
]) check(`file code: "${code}"`, folders.looksLikeFileCode(code));
for (const readable of [
  "Neutrality, 1939-1941",
  "1910-1920: Incoming Executive: State, Secretary, 01/03/1910",
  "Influenza poster",
  "Official Military Personnel File for Henry Reuterdahl",
  "",
]) check(`not a file code: "${readable}"`, !folders.looksLikeFileCode(readable));

// ---------- Long Library titles ----------
const long = "Blackwell Family Papers: Alice Stone Blackwell Papers, 1848-1957; Subject File, 1870-1957; Flores Magón, Ricardo; Miscellany; 2 of 2";
const split = folders.splitLongTitle(long);
check("long title: the end (Flores Magón, Ricardo) stays in the main line",
  split && split.main.endsWith("Flores Magón, Ricardo; Miscellany; 2 of 2") && split.from.startsWith("Blackwell Family Papers"));
check("short title is left alone", folders.splitLongTitle("Letter to Samuel; 1913") === null);

// ---------- Newspaper pages ----------
check("newspaper title",
  folders.rewriteNewspaperTitle("Image 12 of The evening world (New York, N.Y.), November 5, 1918")
    === "The Evening World (New York, N.Y.), November 5, 1918, page 12");
check("newspaper title keeps capitals already there",
  folders.rewriteNewspaperTitle("Image 3 of Bogalusa enterprise and American (Bogalusa, La.), December 12, 1918")
    === "Bogalusa Enterprise and American (Bogalusa, La.), December 12, 1918, page 3");
check("other titles are not touched", folders.rewriteNewspaperTitle("Map of Image 3 of Paris") === "Map of Image 3 of Paris");

// ---------- Folder labels ----------
check("folder label: few pages", folders.folderLabel(24) === "Folder of 24 pages");
check("folder label: many pages", folders.folderLabel(1000) === "Folder of many pages");
check("folder label: one page is not a folder", folders.folderLabel(1) === null);

// ---------- Weak folders come after every other weak result ----------
const takeTurns = (lists) => {
  const out = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) lists.forEach((l) => { if (i < l.length) out.push(l[i]); });
  return out;
};
const search = relevance.readSearch("influenza poster");
const score = (item, i, n) => ({ ...item, ...relevance.scoreResult(item, search, i, n) });
const nara = [
  { id: "folder-1", title: "Official Military Personnel File for Henry Reuterdahl", subjects: [], type: "Text", isFolder: true, institution: "National Archives" },
  { id: "folder-2", title: "Correspondence 1918", subjects: [], type: "Text", isFolder: true, institution: "National Archives" },
  { id: "photo", title: "Hospital ward", subjects: [], type: "Image", institution: "National Archives" },
].map((item, i, all) => score(item, i, all.length));
const dpla = [
  { id: "dpla-weak", title: "Hospital nurse", subjects: [], type: "Image", institution: "Some library" },
].map((item, i, all) => score(item, i, all.length));
check("the made-up folders really are weak", nara.every((item) => item.tier === "weak"));
check("sortByScore: the weak photo comes before the weak folders", relevance.sortByScore(nara)[0].id === "photo");
const merged = relevance.mergeFairly([relevance.sortByScore(nara), dpla], takeTurns).map((item) => item.id);
check(`mergeFairly: both weak folders come last (${merged.join()})`,
  merged.slice(-2).every((id) => id.startsWith("folder")));
check("mergeFairly keeps every result", merged.length === 4);

console.log(`\n${failures ? `${failures} check(s) failed.` : "All checks passed."}`);
if (failures) process.exit(1);
