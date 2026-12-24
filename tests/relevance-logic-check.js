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

// Partial matches count too: of five letters from one college (partial
// matches), 3 stay in the block; the other two wait until the block's other
// cards are placed, and are still all there.
const letters = [
  ...Array.from({ length: 5 }, (_, i) => ({ id: `letter-${i}`, institution: "Claremont Colleges Library", tier: "other" })),
  { id: "oral-history", institution: "Atlanta History Center", tier: "other" },
  { id: "weak-match", institution: "Marietta College", tier: "weak" },
];
check("institution cap: partial matches count toward the cap",
  relevance.limitPerInstitution(letters).map((item) => item.id).join() ===
    "letter-0,letter-1,letter-2,oral-history,weak-match,letter-3,letter-4");

// The blocks are always cards 1-10, 11-20, ..., whatever the tiers. For
// "volador", one museum had 10 cards in the top 30: its partial matches
// weren't counted, and a block could end early, so the blocks drifted away
// from the pages a visitor sees. Here every other card is from the museum,
// strong and partial matches mixed.
const volador = Array.from({ length: 80 }, (_, i) => i % 2 === 0
  ? { id: `museum-${i}`, institution: "Museum of Ethnography", tier: i % 4 === 0 ? "strong" : "other" }
  : { id: `elsewhere-${i}`, institution: `Library ${i}`, tier: i % 3 === 0 ? "weak" : "strong" });
const voladorCapped = relevance.limitPerInstitution(volador);
let voladorWorst = 0;
for (let start = 0; start < 50; start += 10) {
  const inBlock = voladorCapped.slice(start, start + 10).filter((item) => item.institution === "Museum of Ethnography").length;
  voladorWorst = Math.max(voladorWorst, inBlock);
}
check(`institution cap: at most 3 per block of 10 whatever the tier (worst block: ${voladorWorst})`, voladorWorst <= 3);
check("institution cap: mixed tiers, nothing removed",
  voladorCapped.length === volador.length && new Set(voladorCapped).size === volador.length);

// A strong match from a museum that has had its 3 cards waits for the next
// block; the cards behind it (here a strong and a partial match from other
// places) move up one place each.
const mixed = [
  ...Array.from({ length: 4 }, (_, i) => ({ id: `photo-${i}`, institution: "Museum of Ethnography", tier: "strong" })),
  { id: "strong-elsewhere", institution: "Library A", tier: "strong" },
  { id: "partial-elsewhere", institution: "Library B", tier: "other" },
];
check("institution cap: a held-back card comes right after the block's other cards",
  relevance.limitPerInstitution(mixed).map((item) => item.id).join() ===
    "photo-0,photo-1,photo-2,strong-elsewhere,partial-elsewhere,photo-3");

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

// A guaranteed slot goes only to a partial match with every search word in
// its title or subjects. For "suffrage parade", an Italian newsreel about
// Shanghai has both words, but only far apart in a long shot list.
const suffrage = relevance.readSearch("suffrage parade");
const scoreList = (list) => list.map((item, i) => ({ ...item, ...relevance.scoreResult(item, suffrage, i, list.length) }));
const dplaSuffrage = scoreList(Array.from({ length: 4 }, (_, i) => (
  { id: `dpla-${i}`, title: `Suffrage parade ${i}`, type: "Image", institution: `Library ${i}` })));
const europeanaSuffrage = scoreList([
  { id: "shanghai-newsreel", title: "Giornate di fuoco a Shangai", type: "Film/Video", institution: "Cinecittà - Luce",
    subjects: ["Documentary film"],
    description: "A Shinto ceremony takes place in suffrage of the dead. ... 195 - military parade, a ward of soldiers" },
  { id: "parade-for-suffrage", title: "Parade for woman suffrage, Copenhagen", type: "Image", institution: "Workers Museum" },
]);
check("fair share: the newsreel is a partial match with all words (in its description)",
  europeanaSuffrage[0].tier === "other" && europeanaSuffrage[0].score >= 2 && !europeanaSuffrage[0].allWordsInTitleOrSubjects);
check("fair share: words in a different order in the title count as all words",
  europeanaSuffrage[1].tier === "other" && europeanaSuffrage[1].allWordsInTitleOrSubjects);
const suffrageOrder = relevance.mergeFairly([dplaSuffrage, europeanaSuffrage], takeTurns).map((item) => item.id);
check(`fair share: the titled partial match gets the guaranteed slot, the newsreel doesn't (${suffrageOrder.join()})`,
  suffrageOrder.indexOf("parade-for-suffrage") === 1 && suffrageOrder.indexOf("shanghai-newsreel") === 5);

// Round 2 has a floor: a partial match scoring below 0 (a 2018 French text
// scoring -2.5 for "gold rush letters") no longer takes its archive's turn
// ahead of other archives' partial matches; it waits for round 3, where the
// archives take turns again (it stays ahead of its own archive's weak matches).
const goldDpla = [
  { id: "dpla-strong", tier: "strong", score: 9, type: "Text", institution: "D1" },
  { id: "dpla-letter-1", tier: "other", score: 1.7, type: "Text", institution: "D2" },
  { id: "dpla-letter-2", tier: "other", score: 1.6, type: "Text", institution: "D3" },
  { id: "dpla-weak", tier: "weak", score: 0.9, type: "Text", institution: "D4" },
];
const goldEuropeana = [
  { id: "eur-strong", tier: "strong", score: 5, type: "Text", institution: "E1" },
  { id: "eur-2018-text", tier: "other", score: -2.5, type: "Text", institution: "E2" },
  { id: "eur-weak", tier: "weak", score: 0.5, type: "Text", institution: "E3" },
];
const goldOrder = relevance.mergeFairly([goldDpla, goldEuropeana], takeTurns).map((item) => item.id).join();
check(`round 2 floor: a partial match scoring below 0 waits for round 3 (${goldOrder})`,
  goldOrder === "dpla-strong,eur-strong,dpla-letter-1,dpla-letter-2,dpla-weak,eur-2018-text,eur-weak");

// The period: strong matches mostly from 1913-1915. The 1820 "Memoirs of the
// Mexican Revolution" (about Mexico's war of independence) is very far
// outside it; a 1940 photo is outside it but less than 30 years away.
const periodItems = [
  ...[1913, 1913, 1914, 1914, 1915, 1915].map((year) => ({ date: String(year), tier: "strong", type: "Image", score: 8 })),
  { id: "memoirs", date: "1820", tier: "strong", type: "Text", score: 6 },
  { id: "photo-1940", date: "1940", tier: "strong", type: "Image", score: 6 },
];
const core = relevance.applyPeriod(periodItems, {});
const memoirsItem = periodItems.find((item) => item.id === "memoirs");
const photo1940 = periodItems.find((item) => item.id === "photo-1940");
check(`period: core 1913-1915 (${core && `${core.start}-${core.end}`})`, core && core.start === 1913 && core.end === 1915);
check("period: the 1820 memoirs are outside and very far outside", memoirsItem.outsidePeriod && memoirsItem.farOutsidePeriod && memoirsItem.score === 3);
check("period: a 1940 photo loses points but isn't very far outside", photo1940.outsidePeriod && !photo1940.farOutsidePeriod && photo1940.score === 3);

// A strong match very far outside the period waits for round 2, but stays
// above partial and weak matches from its own archive. One only somewhat
// outside it keeps its place in round 1 (with fewer points).
const revolutionA = [
  { id: "A-1913-photo", tier: "strong", score: 8, type: "Image", institution: "A1" },
  { id: "A-1820-memoirs", tier: "strong", score: 3, outsidePeriod: true, farOutsidePeriod: true, type: "Image", institution: "A2" },
  { id: "A-partial", tier: "other", score: 2.5, type: "Image", institution: "A3" },
  { id: "A-weak", tier: "weak", score: 1, type: "Image", institution: "A4" },
];
const revolutionB = [
  { id: "B-photo-1", tier: "strong", score: 7, type: "Image", institution: "B1" },
  { id: "B-photo-2", tier: "strong", score: 6, type: "Image", institution: "B2" },
  { id: "B-weak", tier: "weak", score: 1, type: "Image", institution: "B3" },
];
const revolutionOrder = relevance.mergeFairly([revolutionA, revolutionB], takeTurns).map((item) => item.id).join();
check(`far outside the period: a strong match waits for round 2, above partial and weak matches (${revolutionOrder})`,
  revolutionOrder === "A-1913-photo,B-photo-1,B-photo-2,A-1820-memoirs,A-partial,A-weak,B-weak");
const voladorA = [
  { id: "A-1935-photo", tier: "strong", score: 8, type: "Image", institution: "A1" },
  { id: "A-1908-market", tier: "strong", score: 4, outsidePeriod: true, type: "Image", institution: "A2" },
];
const voladorOrder = relevance.mergeFairly([voladorA, revolutionB], takeTurns).map((item) => item.id).join();
check(`somewhat outside the period: a strong match stays in round 1 (${voladorOrder})`,
  voladorOrder === "A-1935-photo,B-photo-1,A-1908-market,B-photo-2,B-weak");

// ---------- Grouping near-duplicates (server.js) ----------
// server.js starts the website as soon as it is loaded, so this check copies
// just the grouping code out of it (from MONTH_NAMES to the end of
// groupSimilar) and runs that.

const fs = require("fs");
const path = require("path");
const { yearRange } = require("../dates");
const serverCode = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
const groupingStart = serverCode.indexOf("const MONTH_NAMES");
const groupingEnd = serverCode.indexOf("\n}\n", serverCode.indexOf("function groupSimilar(")) + 3;
const { groupSimilar } = new Function("yearRange", serverCode.slice(groupingStart, groupingEnd) + "\nreturn { groupSimilar };")(yearRange);
const groupTitles = (items) => groupSimilar(items, { siteSearch: "" }, "test")
  .map((card) => card.title + (card.similarCount ? ` (+${card.similarCount})` : ""));

// Copies of the same book at two institutions, printed over 1820-21.
const memoirs = groupTitles([
  { title: "Memoirs Of The Mexican Revolution ...", date: "1820", type: "Text", institution: "Austrian National Library" },
  { title: "Memoirs of the Mexican Revolution : including a narrative of the expedition of general Xavier Mina..", date: "1820", type: "Text", institution: "IURIS Digital" },
  { title: "Memoirs of the Mexican revolution including a narrative of the expedition of general Xavier Mina. 1", date: "1821", type: "Text", institution: "Austrian National Library" },
  { title: "Memoirs of the Mexican revolution including a narrative of the expedition of general Xavier Mina. 2", date: "1821", type: "Text", institution: "Austrian National Library" },
]);
check(`grouping: four copies of the 1820-21 Memoirs become one card (${memoirs.join(" | ")})`,
  memoirs.length === 1 && memoirs[0].endsWith("(+3)"));
const yankee = groupTitles([
  { title: "A Yankee trader in the gold rush; the letters of Franklin A. Buck", date: "1930", type: "Text", institution: "University of Virginia" },
  { title: "A Yankee trader in the gold rush : the letters of Franklin A. Buck", date: "1930-01-01T00:00:00Z", type: null, institution: "Boston Public Library" },
]);
check("grouping: the same 1930 book at two libraries (one with no type) becomes one card", yankee.length === 1);

// Things that must stay apart.
const apart = [
  ["different 1970 photos whose captions start the same way", [
    { title: "Members of the Black Panther Party are met on the State Capitol steps", date: "1970", type: "Image", institution: "Library of Congress, Prints and Photographs Division" },
    { title: "Members of the Black Panther Party are met at the airport", date: "1970", type: "Image", institution: "Library of Congress, Prints and Photographs Division" },
  ]],
  ["two letters from the same writer and place to different people", [
    { title: "Benjamin Y. Mellor, San Francisco, California, to Samuel Mellor", date: "1852", type: "Text", institution: "Marietta College" },
    { title: "Benjamin Y. Mellor, San Francisco, California, to his father Samuel Mellor", date: "1852", type: "Text", institution: "Marietta College" },
  ]],
  ["newspapers with the same name from two institutions", [
    { title: "Gold Hill daily news (Gold Hill, N.T. [Nev.]), July 21, 1870", date: "1870-07-21", type: "Newspaper", institution: "Library A" },
    { title: "Gold Hill daily news (Gold Hill, N.T. [Nev.]), May 13, 1871", date: "1871-05-13", type: "Newspaper", institution: "Library B" },
  ]],
  ["two editions printed years apart", [
    { title: "The Mexican side of the Texan revolution [1836] by the chief Mexican participants", date: "[c1926]", type: "Text", institution: "New York Public Library" },
    { title: "The Mexican side of the Texan revolution by the chief Mexican participants", date: "[c1928]", type: "Text", institution: "University of Virginia" },
  ]],
  ["copies without readable years", [
    { title: "Memoirs of the Mexican Revolution including a narrative", date: null, type: "Text", institution: "Library A" },
    { title: "Memoirs of the Mexican Revolution including a narrative", date: "n.d.", type: "Text", institution: "Library B" },
  ]],
  ["short titles (fewer than 5 words) at two institutions", [
    { title: "Black Panthers", date: "1969", type: "Text", institution: "Library A" },
    { title: "Black Panthers", date: "1970", type: "Text", institution: "Library B" },
  ]],
];
for (const [name, items] of apart) {
  check(`grouping: stay apart: ${name}`, groupTitles(items).length === items.length);
}

// The earlier rules still work: one museum's 1913 photos with shuffled
// keyword titles share a day-level date, so they group.
const swedish = groupTitles([
  { title: "revolution, interiör, fotografi, photograph", date: "1913-02-09–1913-02-19", type: "Image", institution: "Museum of Ethnography" },
  { title: "soldater, revolution, kanoner, fotografi", date: "1913-02-09–1913-02-19", type: "Image", institution: "Museum of Ethnography" },
  { title: "gata, revolution, byggnad, fotografi, photograph", date: "1913-02-09–1913-02-19", type: "Image", institution: "Museum of Ethnography" },
]);
check("grouping: photos from one trip with the same day-level date still group", swedish.length === 1 && swedish[0].endsWith("(+2)"));

// Yearly reports differ only by their year, which grouping ignores in titles.
const reports = groupTitles([
  { title: "Annual report of the commissioner of Indian affairs to the Secretary of the Interior 1912", date: "1912", type: "Text", institution: "Library A" },
  { title: "Annual report of the commissioner of Indian affairs to the Secretary of the Interior 1913", date: "1913", type: "Text", institution: "Library B" },
]);
check("grouping: stay apart: yearly reports a year apart", reports.length === 2);

// ---------- Fixes after the second review ----------

// The institution cap may not pull a card from a later round past one that
// is waiting: a poor match (round 3) used to jump ahead of a fourth 1850s
// letter from the same college (round 2).
const capRounds = [
  ...Array.from({ length: 6 }, (_, i) => ({ id: `strong-${i}`, institution: `Place ${i}`, tier: "strong", round: 1 })),
  ...Array.from({ length: 4 }, (_, i) => ({ id: `claremont-${i}`, institution: "Claremont Colleges Library", tier: "other", round: 2 })),
  { id: "french-2018", institution: "Europeana 1914-1918", tier: "other", round: 3 },
];
const capRoundsOrder = relevance.limitPerInstitution(capRounds).map((item) => item.id);
check(`institution cap: a round-3 card can't pass a waiting round-2 card (${capRoundsOrder.slice(8).join()})`,
  capRoundsOrder.indexOf("claremont-3") < capRoundsOrder.indexOf("french-2018"));

// The fallback slot: an archive with nothing in round 1 gets one card, its
// best partial match with a search word in its title or subjects.
const fallbackA = Array.from({ length: 4 }, (_, i) => (
  { id: `dpla-${i}`, tier: "strong", score: 8 - i, type: "Image", institution: `DPLA place ${i}` }));
const fallbackB = [
  { id: "newsreel", tier: "other", score: 3.1, someWordInTitleOrSubjects: false, allWordsInTitleOrSubjects: false, type: "Film/Video", institution: "Istituto Luce" },
  { id: "danish-parade", tier: "other", score: 3.0, someWordInTitleOrSubjects: true, allWordsInTitleOrSubjects: false, type: "Image", institution: "Workers Museum" },
];
const fallbackOrder = relevance.mergeFairly([fallbackA, fallbackB], takeTurns).map((item) => item.id);
check(`fallback slot: Europeana's titled parade photo comes right after round 1, the newsreel after it (${fallbackOrder.join()})`,
  fallbackOrder.indexOf("danish-parade") === 4 && fallbackOrder.indexOf("newsreel") > 4);

// English and Spanish words count as the same word.
const revolutionSearch = relevance.readSearch("mexican revolution");
const spanishRecord = { title: "Fotografía de soldados", subjects: ["Revolución mexicana"], type: "Image" };
const spanishScore = relevance.scoreResult(spanishRecord, revolutionSearch, 0, 1);
check("English–Spanish words: 'Revolución mexicana' counts as having 'mexican revolution'",
  spanishScore.allWordsInTitleOrSubjects && spanishScore.tier === "other");
const sufragioScore = relevance.scoreResult({ title: "Kvindetog", subjects: ["Sufragio femenino"], type: "Image" }, relevance.readSearch("suffrage parade"), 0, 1);
check("English–Spanish words: 'Sufragio femenino' has one of the words of 'suffrage parade'",
  sufragioScore.someWordInTitleOrSubjects && !sufragioScore.allWordsInTitleOrSubjects);

// ---------- Years typed in the search ----------
// "1918 flu": 1918 is the period to lean toward, not a word a record must match.
const fluSearch = relevance.readSearch("1918 flu");
check("typed year: '1918 flu' has topic [flu] and year 1918", fluSearch.topic.join() === "flu" && fluSearch.years.join() === "1918");
check("typed year: a search with no year has no years", relevance.readSearch("gold rush").years.length === 0);
check("typed year: only a year ('1918') still has a topic word", relevance.readSearch("1918").topic.join() === "1918");
check("typed year: 999 and 2101 are not years", relevance.readSearch("route 999 2101").years.length === 0);
const posterSearch = relevance.readSearch("recruitment poster 1915");
const spanItem = { title: "Blackwell family papers", subjects: [], type: "Manuscript", date: "1915-1967" };
check("typed year: '1915' inside a span 1915-1967 no longer counts as a match",
  relevance.scoreResult(spanItem, posterSearch, 0, 1).tier === "weak");
const typedItems = [
  { id: "p1915", date: "1915", tier: "strong", type: "Image", score: 8 },
  { id: "p1965", date: "1965", tier: "strong", type: "Image", score: 8 },
  { id: "p2015", date: "2015", tier: "strong", type: "Image", score: 8 },
  { id: "undated", date: null, tier: "strong", type: "Image", score: 8 },
];
const typedCore = relevance.applyPeriod(typedItems, {}, posterSearch.years);
const byId = (id) => typedItems.find((item) => item.id === id);
check("typed year: the period is the typed year, even with too few results to guess one", typedCore && typedCore.start === 1915 && typedCore.end === 1915 && typedCore.typed === true);
check("typed year: 1915 keeps its score; 1965 and 2015 lose points and are very far outside",
  byId("p1915").score === 8 && byId("p1965").score === 5 && byId("p1965").farOutsidePeriod && byId("p2015").farOutsidePeriod && !byId("p1915").outsidePeriod);
check("typed year: an undated result isn't penalised", byId("undated").score === 8);
check("typed year overrides the guess (6 results from 1913-1915, typed 1960)",
  (() => {
    const items = [1913, 1913, 1914, 1914, 1915, 1915].map((y) => ({ date: String(y), tier: "strong", type: "Image", score: 8 }));
    const c = relevance.applyPeriod(items, {}, [1960]);
    return c.start === 1960 && items.every((item) => item.outsidePeriod);
  })());
check("typed year: the visitor's From-To wins over a typed year", relevance.applyPeriod(typedItems, { from: 1900, to: null }, [1915]) === null);

// ---------- Where the words appear ----------
// A phrase far into a long description is a passing mention, not a strong match.
const workers = relevance.readSearch("women munitions workers");
const score = (item, search) => relevance.scoreResult({ subjects: [], ...item }, search, 0, 1);
const filler = Array.from({ length: 60 }, (_, i) => `scene${i}`).join(" ");
const newsreel = score({ title: "Topical Budget 376-2", type: "Film/Video", description: `${filler} women munitions workers join the parade` }, workers);
const caption = score({ title: "War work, 1914-1918", type: "Image", description: "Women munition workers sorting shells" }, workers);
const titled = score({ title: "Women munitions workers", type: "Image" }, workers);
const reordered = score({ title: "Munitions workers. Women", type: "Image" }, workers);
check("words: a mention deep in a long description isn't a strong match", newsreel.tier === "other");
check("words: a short description (a caption) still makes a strong match", caption.tier === "strong");
check("words: title beats caption beats passing mention", titled.score > caption.score && caption.score > newsreel.score);
check("words: all the words in the title, in another order, beat a passing mention", reordered.score > newsreel.score);
const bonds = relevance.readSearch("war bonds poster");
check("words: a description that opens by calling it a poster counts as a poster",
  score({ title: "World War I", type: "Image", description: "German propaganda poster for war bonds" }, bonds).score -
  score({ title: "World War I", type: "Image", description: "German propaganda picture for war bonds" }, bonds).score === relevance.WEIGHTS.genreMatch);
// The mix of formats never pulls up a film that only mentions the topic.
const formats = [
  ...[1, 2, 3].map((i) => ({ id: `photo-${i}`, tier: "strong", score: 8, type: "Image", institution: `P${i}`, allWordsInTitleOrSubjects: true })),
  { id: "film-mention", tier: "strong", score: 5, type: "Film/Video", institution: "F1", allWordsInTitleOrSubjects: false },
  { id: "letter", tier: "strong", score: 5, type: "Manuscript", institution: "M1", allWordsInTitleOrSubjects: true },
];
const formatOrder = relevance.mergeFairly([formats], takeTurns).map((item) => item.id).join();
check(`mix of formats: brings up the letter, not the film that only mentions the topic (${formatOrder})`,
  formatOrder === "photo-1,photo-2,letter,photo-3,film-mention");

// ---------- Different endings of the same word ----------
const matches = (query, title) => score({ title, type: "Image" }, relevance.readSearch(query)).tier !== "weak";
for (const [query, title] of [["recruitment", "Recruiting station"], ["recruitment", "Each recruit brings peace nearer"],
  ["immigration", "Immigrants at Ellis Island"], ["enlistment", "Men enlisting"], ["settlers", "The settlement"]]) {
  const ok = matches(query, title);
  check(`endings: "${query}" ${title.includes("settlement") ? "stays apart from" : "matches"} "${title}"`, title.includes("settlement") ? !ok : ok);
}
for (const [query, title] of [["organ", "Organizing the union"], ["nation", "Nature study"], ["information", "The informer"],
  ["department", "Departing troops"], ["community", "Communist meeting"], ["general", "Generation"], ["worker", "Works"]]) {
  check(`endings: "${query}" stays apart from "${title}"`, !matches(query, title));
}
const recruit = relevance.readSearch("recruitment");
check("endings: the exact word scores higher than a related form",
  score({ title: "Recruitment office", type: "Image" }, recruit).score > score({ title: "Recruiting office", type: "Image" }, recruit).score);
check("endings: a related form is never a phrase match (strong)", score({ title: "Recruiting office", type: "Image" }, recruit).tier === "other");

// ---------- Newspaper pages ----------
// The Library's text service says what is around the search words on a page,
// and how often each is printed (see passages.js).
const newsPage = (text, counts) => ({ title: "The Evening Star, page 5", type: "Newspaper", pageMatch: { text, counts: new Map(Object.entries(counts)) } });
const rustling = relevance.readSearch("cattle rustling");
const report = score(newsPage("charged with cattle rustling, Ed Carr turned state's evidence", { cattle: 10, rustling: 2 }), rustling);
const longReport = score(newsPage("cattle rustling cases from the Larb hills", { cattle: 8, rustling: 5 }), rustling);
const mention = score(newsPage("a story of cattle rustling and murder", { cattle: 1, rustling: 2 }), rustling);
const spread = score(newsPage("cattle sold at market; the rustling of leaves", { cattle: 40, rustling: 9 }), rustling);
const noPassage = score({ title: "The Evening Star, page 5", type: "Newspaper" }, rustling);
check("newspapers: a page that repeats the words, side by side, is a strong match", report.tier === "strong" && report.aboutPage);
check("newspapers: more mentions score higher", longReport.score > report.score);
check("newspapers: a single mention isn't a strong match", mention.tier === "other");
check("newspapers: words far apart aren't a strong match, however often they appear", spread.tier === "other");
check("newspapers: a page without a passage ranks as before", noPassage.tier === "other" && noPassage.score === mention.score);
check("newspapers: a record titled with the words still beats any page",
  score({ title: "Cattle rustling", type: "Image" }, rustling).score > longReport.score);
check("newspapers: one common word on a page isn't enough",
  score(newsPage("the cattle came home", { cattle: 60 }), relevance.readSearch("cattle")).tier === "other");
check("newspapers: plurals and small words don't matter",
  score(newsPage("the boards of the health office", { boards: 1, board: 1, health: 3 }), relevance.readSearch("board of health")).tier === "strong");
check("newspapers: initials the Library doesn't count are skipped",
  score(newsPage("Miss Ida B. Wells spoke", { ida: 3, wells: 4, well: 2 }), relevance.readSearch("ida b wells")).tier === "strong");

// The Library sends 20 pages at once: only the best 3 join the first round.
const paperList = [
  ...Array.from({ length: 6 }, (_, i) => ({ id: `page-${i}`, tier: "strong", score: 4 - i / 10, type: "Newspaper", aboutPage: true })),
  { id: "photo", tier: "other", score: 3.85, type: "Image" },
];
const paperOrder = relevance.mergeFairly([relevance.sortByScore(paperList)], takeTurns).map((item) => item.id).join();
check(`newspapers: 3 pages first, then the rest by points among the partial matches (${paperOrder})`,
  paperOrder === "page-0,page-1,page-2,photo,page-3,page-4,page-5");
// They help to guess the period, but can't outvote the records of a later topic.
const modern = [
  ...Array.from({ length: 50 }, (_, i) => ({ date: String(1966 + (i % 6)), tier: "strong", type: "Image", score: 8 })),
  ...Array.from({ length: 20 }, () => ({ date: "1901-06-21", tier: "strong", type: "Newspaper", aboutPage: true, score: 4 })),
];
const modernCore = relevance.applyPeriod(modern, {});
check(`newspapers: 20 pages about circus panthers don't move the Black Panther Party's period (${modernCore.start}-${modernCore.end})`, modernCore.start >= 1960);
const fewRecords = [1940, 1941, 1942].map((y) => ({ date: String(y), tier: "strong", type: "Image", score: 6 }));
const wellsPages = [1893, 1894, 1894].map((y) => ({ date: String(y), tier: "strong", type: "Newspaper", aboutPage: true, score: 4 }));
check("newspapers: but the best pages do help to find the period", relevance.applyPeriod([...fewRecords, ...wellsPages], {}).start < 1900);
check("newspapers: a search made only of initials doesn't lift every page",
  score(newsPage("the I. W. W. met", {}), relevance.readSearch("i w w")).tier === "other");
check("newspapers: a page named after the search gets its words' points once",
  (() => {
    const page = { ...newsPage("the Evening Star, evening star", { evening: 9, star: 9 }), title: "Evening Star (Washington, D.C.), July 13, 1894" };
    const points = (item) => score(item, relevance.readSearch("evening star")).score;
    return Math.abs(points(page) - points({ ...page, pageMatch: undefined }) - 1.5) < 0.001; // only phraseOnPage is added
  })());
const shareOrder = relevance.mergeFairly([relevance.sortByScore([...paperList.slice(0, 3),
  { id: "parade-photo", tier: "other", score: 3.5, type: "Image", allWordsInTitleOrSubjects: true }, ...paperList.slice(3)])], takeTurns).map((item) => item.id);
check("newspapers: pages don't take the places kept for good photos", shareOrder.indexOf("parade-photo") === 3);
check("newspapers: each card appears once", new Set(shareOrder).size === shareOrder.length && shareOrder.length === 8);

console.log(`\n${failures ? `${failures} check(s) failed.` : "All checks passed."}`);
if (failures) process.exit(1);
