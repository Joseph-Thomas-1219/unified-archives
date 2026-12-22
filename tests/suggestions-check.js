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
const queries = (search, range) => suggest(search, range).map((s) => s.query);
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

// ---------- Periods ----------
// Exactly these suggestions, for these words and From/To years.
function exactly(search, want, range) {
  const got = queries(search, range);
  const when = range ? ` (${range.from || ""}-${range.to || ""})` : "";
  check(`"${search}"${when}: ${JSON.stringify(got)}`, JSON.stringify(got) === JSON.stringify(want));
}
exactly("war bonds 1943", ["Kriegsanleihe", "war loan 1943"]);
exactly("war bonds", ["Kriegsanleihe", "war loan"], { from: 1941, to: 1945 });
exactly("war bonds", ["Kriegsanleihe", "war loan"], { from: 1941, to: null });
exactly("war bonds 1917", ["Liberty Loan 1917", "Kriegsanleihe", "emprunt de la défense nationale", "war loan 1917"]);
exactly("war bonds", queries("war bonds"), { from: null, to: 1920 });
exactly("european war 1939", []);
exactly("european war", [], { from: 1939, to: 1945 });
exactly("Spanish flu 1957", []); // "flu" inside it doesn't slip through
exactly("flu 1957", ["influenza 1957", "grippe 1957"]);
check("no Selective Service for the Civil War", !queries("conscription 1863").includes("Selective Service 1863"));

check("World War I veterans, 1930-1935", queries("World War I veterans", { from: 1930, to: 1935 }).includes("First World War veterans"));
check("internment records of the 1980s redress", queries("Japanese American internment 1988").includes("Japanese American incarceration 1988"));

// ---------- Foreign words: English on its own ----------
exactly("refugiados españoles", ["refugees", "displaced persons", "réfugiés", "Flüchtlinge"]);
exactly("refugiados 1939", ["refugees 1939", "réfugiés", "Flüchtlinge"]);

// ---------- Set phrases ----------
exactly("slave trade", []);
exactly("american indian movement", []);
exactly("Civil Rights Act", []);
exactly("Selective Service Act", []);
exactly("Immigration Act 1924", []);
includes("slave trade refugees", "slave trade displaced persons");

// ---------- "abolition" only on its own ----------
includes("abolition", "antislavery");
includes("abolition 1850", "antislavery 1850");
nothing("abolition of the death penalty");

// ---------- Arriving and leaving are told apart ----------
const noteOf = (search, want) => suggest(search).find((s) => s.query === want)?.note;
check("emigration note", noteOf("immigration", "emigration") === "leaving a country");
check("immigration note", noteOf("emigration", "immigration") === "moving into a country");
check("emigrants note", noteOf("immigrants", "emigrants") === "people leaving");
check("immigrants note", noteOf("emigrants", "immigrants") === "people arriving");

// ---------- The list itself is well formed ----------
const allowed = ["term", "language", "note", "matchOnly", "years", "alone"];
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
    if (t.years && !(t.years.length === 2 && t.years.every(Number.isInteger) && t.years[0] <= t.years[1])) {
      problems.push(`${where}, "${t.term}": years should look like [1914, 1919]`);
    }
    const k = key(t.term);
    if (seenTerms.has(k)) problems.push(`"${t.term}" is listed twice (${seenTerms.get(k)} and ${where})`);
    seenTerms.set(k, where);
  }
});
check(`${GROUPS.length} groups, well formed: ${JSON.stringify(problems)}`, problems.length === 0);

console.log(failures ? `\n${failures} check(s) failed.` : "\nAll checks passed.");
process.exit(failures ? 1 : 0);
