// tests/suggestions-check.js — checks of the "Also try" searches (suggestions.js).
//
// Usage:  node tests/suggestions-check.js
// Needs no internet and no running site. Prints pass/fail for each check and
// exits with an error code if any check fails.

const { suggest, GROUPS, wordsOf, MOST_SUGGESTIONS } = require("../suggestions");

let failures = 0;
function check(name, ok) {
  if (!ok) failures += 1;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}`);
}
const queries = (search, groups) => suggest(search, groups).map((s) => s.query);
function includes(search, want) {
  const got = queries(search);
  check(`"${search}" suggests "${want}": ${JSON.stringify(got)}`, got.includes(want));
}
function nothing(search) {
  const got = queries(search);
  check(`"${search}" suggests nothing: ${JSON.stringify(got)}`, got.length === 0);
}

// ---------- Phrases, capitals, accents, plurals ----------
includes("war bonds", "Liberty Loan");
includes("war bonds", "Kriegsanleihe");
includes("WAR BONDS poster", "Liberty Loan poster");
includes("war bond", "Liberty Loan");
includes("refugiados", "refugees");
includes("refugies", "refugees"); // typed without the accents
includes("Réfugiés", "refugees");
includes("Flüchtlinge", "refugees");
includes("fluchtlinge", "refugees");
includes("recruitment posters", "recruiting posters");
includes("womens suffrage", "woman suffrage");
includes("women’s suffrage parade", "woman suffrage parade");
includes("guerre d'Espagne", "Spanish Civil War");
includes("Japanese-American internment", "Japanese American incarceration");

// ---------- Whole words only ----------
nothing("prewar bonds");
nothing("war bondsman");
nothing("fluent speakers");
nothing("bonds of war");
nothing("lightning strike");
nothing("suffrage"); // "suffrage" alone could be about any group's vote

// ---------- Foreign terms stand alone; English ones keep the rest ----------
includes("war bonds poster", "Kriegsanleihe");
check("no mixed-language suggestion", !queries("war bonds poster").includes("Kriegsanleihe poster"));
check("the language is in the note", suggest("war bonds").find((s) => s.query === "Kriegsanleihe").note === "German");
check("the period is in the note", suggest("war bonds").find((s) => s.query === "Liberty Loan").note === "American, First World War");

// ---------- Years ----------
includes("war bonds 1918", "Liberty Loan 1918");
includes("1918 flu", "1918 Spanish influenza");
includes("war bonds 1918", "Kriegsanleihe"); // foreign: no year

// ---------- Longest phrase wins ----------
includes("Spanish flu", "Spanish influenza");
check("no 'Spanish Spanish influenza'", !queries("Spanish flu").some((q) => /Spanish Spanish/i.test(q)));

// ---------- No duplicates, never the search itself, at most 4 ----------
const samples = ["war bonds", "World War I war bonds", "1918 Spanish influenza", "Holocaust Shoah", "refugee", "immigrants immigration"];
for (const group of GROUPS) for (const t of group) samples.push(typeof t === "string" ? t : t.term);
const key = (text) => wordsOf(text).map((w) => w.word.replace(/s$/, "")).join(" ");
const bad = samples.filter((search) => {
  const keys = queries(search).map(key);
  return keys.length > MOST_SUGGESTIONS || new Set(keys).size !== keys.length || keys.includes(key(search));
});
check(`at most 4, no duplicates, never the search itself (${samples.length} searches): ${JSON.stringify(bad)}`, bad.length === 0);
check("'Holocaust Shoah' doesn't repeat a word", !queries("Holocaust Shoah").some((q) => /(\w+) \1/.test(q)));

// ---------- No match ----------
nothing("volador");
nothing("");
nothing("!!!");
nothing("1918");

// ---------- The list itself is well formed ----------
const allowed = ["term", "language", "note", "matchOnly"];
const problems = [];
const seenTerms = new Map();
GROUPS.forEach((group, i) => {
  const where = `group ${i + 1}`;
  if (!Array.isArray(group) || group.length < 2) return problems.push(`${where}: needs at least two terms`);
  const terms = group.map((t) => (typeof t === "string" ? { term: t } : t));
  if (!terms.some((t) => !t.matchOnly)) problems.push(`${where}: nothing to suggest`);
  if (!terms.some((t) => !t.matchOnly && !t.language)) problems.push(`${where}: needs an English term`);
  for (const t of terms) {
    if (!t || typeof t.term !== "string" || !t.term.trim() || t.term !== t.term.trim()) {
      problems.push(`${where}: a term is missing or has stray spaces`);
      continue;
    }
    for (const field of Object.keys(t)) {
      if (!allowed.includes(field)) problems.push(`${where}, "${t.term}": unknown field "${field}"`);
    }
    const k = key(t.term);
    if (seenTerms.has(k)) problems.push(`"${t.term}" is listed twice (${seenTerms.get(k)} and ${where})`);
    seenTerms.set(k, where);
  }
});
check(`${GROUPS.length} groups, well formed: ${JSON.stringify(problems)}`, problems.length === 0);

console.log(failures ? `\n${failures} check(s) failed.` : "\nAll checks passed.");
process.exit(failures ? 1 : 0);
