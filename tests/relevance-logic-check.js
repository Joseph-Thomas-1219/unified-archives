// tests/relevance-logic-check.js — quick checks of relevance.js with made-up results.
//
// Usage:  node tests/relevance-logic-check.js
// Needs no internet and no running site (unlike relevance-check.js, which asks
// the real archives). Prints pass/fail for each check and exits with an
// error code if any check fails.

const relevance = require("../relevance");

let failures = 0;
function check(name, ok) {
  if (!ok) failures += 1;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}`);
}

// ---------- Searches made only of common words ----------
// "the" or "de la" used to leave no topic words, so every score was NaN
// (0 divided by 0) and sorting broke.

const sample = [
  { title: "The Gold Rush", subjects: ["California"], type: "Text" },
  { title: "Carta de la familia", subjects: [], type: "Manuscript" },
  { title: "Untitled", subjects: [], type: "Image" },
];

for (const query of ["the", "de la", "!!!", "of the and"]) {
  const search = relevance.readSearch(query);
  const scored = sample.map((item, i) => ({ ...item, ...relevance.scoreResult(item, search, i, sample.length) }));
  const allNumbers = scored.every((item) => Number.isFinite(item.score));
  const sorted = relevance.sortByScore(scored);
  check(`"${query}": every score is a number`, allNumbers);
  check(`"${query}": sorting keeps all ${sample.length} results`, sorted.length === sample.length);
}
check(`"de la" still matches "Carta de la familia"`, (() => {
  const search = relevance.readSearch("de la");
  return relevance.scoreResult(sample[1], search, 0, 1).tier === "strong";
})());

// ---------- One institution can't flood the list ----------
// 30 cards from one museum followed by 40 from other places: each block of
// 10 (up to card 50) may hold at most 3 from the museum. (With too few other
// cards to fill a block, the museum's cards simply follow; nothing is dropped.)

const list = [
  ...Array.from({ length: 30 }, (_, i) => ({ id: `museum-${i}`, institution: "Museum of Ethnography", tier: "strong" })),
  ...Array.from({ length: 40 }, (_, i) => ({ id: `other-${i}`, institution: `Library ${i}`, tier: "strong" })),
];
const capped = relevance.limitPerInstitution(list);

check("institution cap: nothing removed", capped.length === list.length && new Set(capped).size === list.length);
let worstBlock = 0;
for (let start = 0; start < 50; start += 10) {
  const inBlock = capped.slice(start, start + 10).filter((item) => item.institution === "Museum of Ethnography").length;
  worstBlock = Math.max(worstBlock, inBlock);
}
check(`institution cap: at most 3 from one museum in each block of 10 up to card 50 (worst block: ${worstBlock})`, worstBlock <= 3);
const museumOrder = capped.filter((item) => item.institution === "Museum of Ethnography").map((item) => item.id);
check("institution cap: the museum's cards keep their order", museumOrder.join() === list.slice(0, 30).map((item) => item.id).join());
check("institution cap: the first card stays first", capped[0].id === "museum-0");

// Cards with no institution are never held back.
const unnamed = Array.from({ length: 12 }, (_, i) => ({ id: `unknown-${i}`, institution: null, tier: "strong" }));
check("institution cap: cards with no institution keep their places",
  relevance.limitPerInstitution(unnamed).map((item) => item.id).join() === unnamed.map((item) => item.id).join());

// Partial matches are never held back: for "gold rush letters", five 1850s
// letters from one college (partial matches) must not drop below a 2002
// oral history or a weak match.
const letters = [
  ...Array.from({ length: 5 }, (_, i) => ({ id: `letter-${i}`, institution: "Claremont Colleges Library", tier: "other" })),
  { id: "oral-history", institution: "Atlanta History Center", tier: "other" },
  { id: "weak-match", institution: "Marietta College", tier: "weak" },
];
check("institution cap: partial matches keep their places",
  relevance.limitPerInstitution(letters).map((item) => item.id).join() === letters.map((item) => item.id).join());

// A held-back strong match never lets a poorer match jump ahead of it.
const mixed = [
  ...Array.from({ length: 4 }, (_, i) => ({ id: `photo-${i}`, institution: "Museum of Ethnography", tier: "strong" })),
  { id: "strong-elsewhere", institution: "Library A", tier: "strong" },
  { id: "partial-elsewhere", institution: "Library B", tier: "other" },
];
check("institution cap: only strong matches move ahead of a held-back card",
  relevance.limitPerInstitution(mixed).map((item) => item.id).join() ===
    "photo-0,photo-1,photo-2,strong-elsewhere,photo-3,partial-elsewhere");

// ---------- Fair merging ----------
// A strong match that lost most of its points (score below 2, e.g. a 2019
// article far outside the period) waits for the second round instead of
// taking its archive's turn at the top.

const takeTurns = (lists) => {
  const merged = [];
  for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i++) {
    for (const l of lists) if (l[i]) merged.push(l[i]);
  }
  return merged;
};
const archiveA = [
  { id: "A-good", tier: "strong", score: 8, type: "Image", institution: "A1" },
  { id: "A-late-article", tier: "strong", score: -1, type: "Text", institution: "A2" },
];
const archiveB = [
  { id: "B-good-1", tier: "strong", score: 7, type: "Image", institution: "B1" },
  { id: "B-good-2", tier: "strong", score: 6, type: "Image", institution: "B2" },
  { id: "B-partial", tier: "other", score: 1, type: "Image", institution: "B3" },
];
const merged = relevance.mergeFairly([archiveA, archiveB], takeTurns).map((item) => item.id).join();
check(`fair merge: low-scoring strong match waits for round 2 (${merged})`,
  merged === "A-good,B-good-1,B-good-2,A-late-article,B-partial");

console.log(`\n${failures ? `${failures} check(s) failed.` : "All checks passed."}`);
if (failures) process.exit(1);
