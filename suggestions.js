// suggestions.js — "Also try" searches.
//
// Archives use the words of their time and their own language: American First
// World War records say "Liberty Loan", not "war bonds", and German ones say
// "Kriegsanleihe". When a search uses one term in a group below, the page
// offers the others. Nothing is searched until the visitor clicks one, and
// this file does not change how results are ranked.
//
// ---------- How to add or change a group ----------
// A group is a list in square brackets, holding terms that are useful
// alternatives for each other (not just related topics). Each term is either:
//   "words in quotes"                            an English term
//   { term: "...", language: "German" }          a term in another language
//   { term: "...", note: "American" }            a note shown beside it
//   { term: "...", matchOnly: true }             recognized when typed, but
//                                                never suggested
//   { term: "...", years: [1914, 1919] }         only fits these years
//   { term: "...", matchOnly: true, alone: true }  recognized only when it is
//                                                the whole search (years aside)
//
// `years` is for a term that would mislead outside its period ("Liberty Loan"
// for 1943). If the years typed in the search, or in From/To, fall wholly
// outside it, the term isn't suggested, and typing it brings no suggestions
// from its group. With no years at all it is suggested as usual. Where records
// run later than the event, the last year allows a few more. Set it only when
// you are sure. Names still used long afterwards ("World War I") get a longer
// period than words of the time ("European War").
//
// Names that must stay whole ("slave trade") go in FIXED_PHRASES, below.
// Put a comma after every term and every group. Put the most useful terms
// first: at most 4 suggestions are shown.
//
// Capitals, accents and simple plurals don't matter ("Refugiado" matches
// "refugiados"), so there is no need to list those separately.
// Only add a term you are sure records really use. Never add slurs.
// After editing, check the list:  node tests/suggestions-check.js

const GROUPS = [
  // ---------- War ----------
  [
    "war bonds",
    { term: "Liberty Loan", note: "American, First World War", years: [1917, 1920] },
    { term: "Kriegsanleihe", language: "German", note: "First World War", years: [1914, 1919] },
    { term: "emprunt de la défense nationale", language: "French", note: "First World War", years: [1915, 1920] },
    { term: "war loan", note: "British" },
  ],
  [
    "recruitment",
    "recruiting", // the Library of Congress's word
    "enlistment",
    { term: "reclutamiento", language: "Spanish" },
    { term: "recrutement", language: "French" },
  ],
  [
    "conscription",
    { term: "draft registration", note: "American" },
    { term: "Selective Service", note: "American", years: [1917, 2100] },
    { term: "Wehrpflicht", language: "German" },
    { term: "servicio militar obligatorio", language: "Spanish" },
    { term: "military draft", matchOnly: true },
  ],
  [
    { term: "World War I", years: [1914, 1938] },
    { term: "First World War", years: [1914, 1938] },
    { term: "European War", note: "older catalog term, 1914–1918", years: [1914, 1920] },
    { term: "Erster Weltkrieg", language: "German", years: [1914, 1938] },
    { term: "Première Guerre mondiale", language: "French", years: [1914, 1938] },
    { term: "Primera Guerra Mundial", language: "Spanish", years: [1914, 1938] },
    { term: "Great War", note: "name used at the time", years: [1914, 1938] },
    { term: "WWI", matchOnly: true, years: [1914, 1938] },
    { term: "WW1", matchOnly: true, years: [1914, 1938] },
  ],
  [
    { term: "World War II", years: [1939, 1955] },
    { term: "Second World War", years: [1939, 1955] },
    { term: "Zweiter Weltkrieg", language: "German", years: [1939, 1955] },
    { term: "Seconde Guerre mondiale", language: "French", years: [1939, 1955] },
    { term: "Segunda Guerra Mundial", language: "Spanish", years: [1939, 1955] },
    { term: "WWII", matchOnly: true, years: [1939, 1955] },
    { term: "WW2", matchOnly: true, years: [1939, 1955] },
  ],
  [
    "rationing",
    { term: "food conservation", note: "American, First World War", years: [1917, 1920] },
    { term: "Lebensmittelkarten", language: "German", note: "ration cards" },
    { term: "rationnement", language: "French" },
    { term: "racionamiento", language: "Spanish" },
    "ration books",
  ],
  [
    "victory gardens",
    { term: "war gardens", note: "First World War", years: [1917, 1920] },
  ],
  [
    "propaganda",
    { term: "psychological warfare", note: "military records, Second World War on", years: [1939, 2100] },
    { term: "propagande", language: "French" },
  ],
  [
    "shell shock",
    { term: "war neurosis", note: "medical term of the time" },
    { term: "combat fatigue", note: "Second World War", years: [1941, 1955] },
  ],
  [
    "Spanish Civil War",
    { term: "Guerra Civil Española", language: "Spanish" },
    { term: "guerre d'Espagne", language: "French" },
    { term: "Spanischer Bürgerkrieg", language: "German" },
  ],
  [
    "Holocaust",
    "Shoah",
    { term: "Judenverfolgung", language: "German", note: "persecution of Jews" },
  ],

  // ---------- Health ----------
  [
    { term: "Spanish influenza", note: "1918–19 pandemic", years: [1918, 1922] },
    "influenza",
    { term: "gripe española", language: "Spanish", years: [1918, 1922] },
    { term: "grippe espagnole", language: "French", years: [1918, 1922] },
    { term: "Spanische Grippe", language: "German", years: [1918, 1922] },
    { term: "grippe", note: "older word for influenza, also French" },
    { term: "Spanish flu", matchOnly: true, years: [1918, 1922] },
    { term: "flu", matchOnly: true },
  ],

  // ---------- Movements and rights ----------
  [
    { term: "woman suffrage", note: "wording of the time" },
    "women's suffrage",
    "votes for women",
    { term: "Frauenwahlrecht", language: "German" },
    { term: "sufragio femenino", language: "Spanish" },
    { term: "suffrage féminin", language: "French" },
    { term: "suffragettes", note: "mostly British" },
  ],
  [
    "civil rights",
    { term: "derechos civiles", language: "Spanish" },
    { term: "droits civiques", language: "French" },
    { term: "Bürgerrechte", language: "German" },
  ],
  [
    "segregation",
    { term: "Jim Crow", note: "American" },
  ],
  [
    "slavery",
    "enslaved people",
    { term: "slaves", note: "older wording, common in catalogs" },
    { term: "esclavitud", language: "Spanish" },
    { term: "Sklaverei", language: "German" },
    { term: "esclavage", language: "French" },
  ],
  [
    "antislavery",
    "abolitionists",
    "anti-slavery",
    "abolition of slavery",
    { term: "abolitionism", matchOnly: true },
    // Alone only: "abolition of child labor" isn't about slavery.
    { term: "abolition", matchOnly: true, alone: true },
  ],
  [
    { term: "United States Colored Troops", note: "official name of Civil War units", years: [1863, 1870] },
    "African American soldiers",
  ],
  [
    "temperance",
    "prohibition",
    { term: "Eighteenth Amendment", note: "American", years: [1917, 1933] },
    { term: "ley seca", language: "Spanish" },
  ],

  // ---------- Work and hard times ----------
  [
    "labor strikes",
    "strikers",
    { term: "huelga", language: "Spanish" },
    { term: "grève", language: "French" },
    { term: "Streik", language: "German" },
    "walkout",
    { term: "labour strikes", matchOnly: true },
  ],
  [
    "child labor",
    { term: "Kinderarbeit", language: "German" },
    { term: "travail des enfants", language: "French" },
    { term: "trabajo infantil", language: "Spanish" },
    { term: "child labour", matchOnly: true },
  ],
  [
    "Great Depression",
    { term: "Weltwirtschaftskrise", language: "German" },
    { term: "Gran Depresión", language: "Spanish" },
    { term: "Grande Dépression", language: "French" },
  ],

  // ---------- Migration and peoples ----------
  [
    "refugees",
    { term: "displaced persons", note: "mostly 1940s", years: [1944, 1957] },
    { term: "refugiados", language: "Spanish" },
    { term: "réfugiés", language: "French" },
    { term: "Flüchtlinge", language: "German" },
  ],
  [
    { term: "immigrants", note: "people arriving" },
    { term: "emigrants", note: "people leaving" },
    { term: "inmigrantes", language: "Spanish" },
    { term: "Einwanderer", language: "German" },
    { term: "Auswanderer", language: "German", note: "people leaving" },
  ],
  [
    { term: "immigration", note: "moving into a country" },
    { term: "emigration", note: "leaving a country" },
    { term: "inmigración", language: "Spanish" },
    { term: "Einwanderung", language: "German" },
    { term: "Auswanderung", language: "German", note: "people leaving" },
  ],
  [
    "Native American",
    { term: "American Indian", note: "common in catalogs and federal records" },
    { term: "Indians of North America", note: "older catalog term" },
  ],
  [
    { term: "Japanese American incarceration", years: [1941, 1992] },
    { term: "Japanese American internment", years: [1941, 1992] },
    { term: "Japanese American relocation", note: "government wording of the time", years: [1941, 1948] },
    { term: "War Relocation Authority", note: "agency that ran the camps", years: [1941, 1948] },
    { term: "Japanese internment", matchOnly: true, years: [1941, 1992] },
  ],
  [
    "bracero",
    { term: "Mexican Farm Labor Program", note: "official name, 1942–1964", years: [1942, 1966] },
  ],

  // ---------- Mexico ----------
  [
    "Mexican Revolution",
    { term: "Revolución Mexicana", language: "Spanish" },
  ],
  [
    "corridos",
    "Mexican ballads",
  ],
];

// ---------- Set phrases ----------
// Names and fixed phrases whose words are never swapped: "slave trade" must
// not become "slavery trade". A search containing one gets no suggestion from
// the words inside it; other matches in the same search still work.
const FIXED_PHRASES = [
  // Slavery
  "slave trade",
  "slave trader",
  "slave ship",
  "slave owner",
  "slave holder",
  "slave state",
  "slave narrative",
  "slave revolt",
  "slave rebellion",
  "slave market",
  "slave auction",
  "slave code",
  "slave quarters",
  "Fugitive Slave Act",
  "Fugitive Slave Law",
  "Anti-Slavery Society",
  "Antislavery Society",
  // Laws
  "Civil Rights Act",
  "Selective Service Act",
  "Immigration Act",
  "Displaced Persons Act",
  "prohibition of", // "prohibition of slavery" isn't about alcohol
  // Organizations and campaigns
  "American Indian Movement",
  "National Congress of American Indians",
  "National Museum of the American Indian",
  "Native American Church",
  "Civil Rights Commission",
  "Commission on Civil Rights",
  "Selective Service System",
  "Immigration and Naturalization Service",
  "Bureau of Immigration",
  "Emigrant Aid",
  "Temperance Union",
  "Prohibition Party",
  "International Refugee Organization",
  "Victory Liberty Loan",
];

const MOST_SUGGESTIONS = 4;

// ---------- Matching ----------

// The words of a text, lowercase and without accents, with where each one
// starts and ends (so the rest of the search can be kept as typed).
// "women's" counts as one word, "womens"; "d'Espagne" as two.
function wordsOf(text) {
  return [...text.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’]s(?![\p{L}\p{N}]))?/gu)].map((m) => ({
    word: m[0].toLowerCase().normalize("NFD").replace(/[\u0300-\u036f'’]/g, ""),
    start: m.index,
    end: m.index + m[0].length,
  }));
}

// The same word, allowing for a simple plural: strike/strikes, army/armies.
function sameWord(a, b) {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short === long) return true;
  if (short.length < 3) return false;
  return long === short + "s" || (short.endsWith("y") && long === short.slice(0, -1) + "ies");
}

// Where the words of `phrase` first appear, whole and in order, in `words`
// (-1 if they don't).
function findPhrase(words, phrase) {
  for (let i = 0; i + phrase.length <= words.length; i++) {
    if (phrase.every((p, j) => sameWord(p.word, words[i + j].word))) return i;
  }
  return -1;
}

const sameSearch = (a, b) => a.length === b.length && findPhrase(a, b) === 0;

const isYear = (w) => /^\d{4}$/.test(w) && Number(w) >= 1000 && Number(w) <= 2100;

// Up to 4 suggested searches for `query`: [{ query, note }], note may be "".
// An English alternative replaces the matched words and keeps the rest of the
// search (including any year). Because mixing languages finds little, another
// language is suggested on its own, and when the matched words are foreign,
// the English alternatives are too (with any year).
// range: the From/To years, { from, to }; either or both may be missing.
function suggest(query, range = {}, groups = GROUPS) {
  const text = String(query || "").trim();
  const words = wordsOf(text);

  // When the search is about: the years typed in it, and From/To. A term with
  // `years` must overlap each of those that is given.
  const typedYears = words.filter((w) => isYear(w.word));
  const spans = [];
  if (typedYears.length) {
    const numbers = typedYears.map((w) => Number(w.word));
    spans.push([Math.min(...numbers), Math.max(...numbers)]);
  }
  if (range.from || range.to) spans.push([range.from || -Infinity, range.to || Infinity]);
  const fits = ({ years }) => !years || spans.every(([from, to]) => from <= years[1] && to >= years[0]);

  // Every term found in the search, longest first, so "Spanish flu" wins
  // over "flu". Overlapping and second matches in one group are dropped.
  const found = [];
  for (const group of groups) {
    const terms = group.map((t) => (typeof t === "string" ? { term: t } : t));
    for (const entry of terms) {
      const phrase = wordsOf(entry.term);
      const at = findPhrase(words, phrase);
      if (at < 0) continue;
      if (entry.alone && words.length !== phrase.length + typedYears.length) continue;
      found.push({ terms, entry, at, length: phrase.length });
    }
  }
  found.sort((a, b) => b.length - a.length || a.at - b.at);
  const overlaps = (a, b) => a.at < b.at + b.length && b.at < a.at + a.length;
  const matches = [];
  for (const match of found) {
    if (!matches.some((m) => m.terms === match.terms || overlaps(match, m))) matches.push(match);
  }

  // Where the set phrases sit in the search.
  const fixed = FIXED_PHRASES.map(wordsOf)
    .map((phrase) => ({ at: findPhrase(words, phrase), length: phrase.length }))
    .filter((span) => span.at >= 0);
  // Dropped only now, so a shorter term inside a dropped one can't slip in.
  const usable = matches.filter((m) => fits(m.entry) && !fixed.some((span) => overlaps(m, span)));

  // The possible searches for each match, in the order the group lists them.
  const lists = usable.map(({ terms, entry, at, length }) => {
    const before = text.slice(0, words[at].start);
    const after = text.slice(words[at + length - 1].end);
    const rest = [words.slice(0, at), words.slice(at + length)];
    const typed = words.slice(at, at + length);
    const yearText = typedYears.map((w) => text.slice(w.start, w.end));
    return terms
      .filter((t) => {
        const phrase = wordsOf(t.term);
        // Not what was typed, not something the rest already says, and right
        // for the period.
        return !t.matchOnly && fits(t) && !sameSearch(phrase, typed) && rest.every((part) => findPhrase(part, phrase) < 0);
      })
      .map((t) => {
        let next = before + t.term + after;
        if (t.language) next = t.term;
        else if (entry.language) next = [t.term, ...yearText].join(" ");
        return { query: next, note: [t.language, t.note].filter(Boolean).join(", ") };
      });
  });

  // Take turns between the matches, skipping repeats.
  const suggestions = [];
  const seen = [words];
  for (let i = 0; lists.some((list) => i < list.length); i++) {
    for (const list of lists) {
      if (suggestions.length >= MOST_SUGGESTIONS) return suggestions;
      if (i >= list.length) continue;
      const itsWords = wordsOf(list[i].query);
      if (seen.some((other) => sameSearch(other, itsWords))) continue;
      seen.push(itsWords);
      suggestions.push(list[i]);
    }
  }
  return suggestions;
}

module.exports = { suggest, GROUPS, FIXED_PHRASES, wordsOf, MOST_SUGGESTIONS };
