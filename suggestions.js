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
    { term: "Liberty Loan", note: "American, First World War" },
    { term: "Kriegsanleihe", language: "German" },
    { term: "emprunt de la défense nationale", language: "French", note: "First World War" },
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
    { term: "Selective Service", note: "American" },
    { term: "Wehrpflicht", language: "German" },
    { term: "servicio militar obligatorio", language: "Spanish" },
    { term: "military draft", matchOnly: true },
  ],
  [
    "World War I",
    "First World War",
    { term: "European War", note: "older catalog term, 1914–1918" },
    { term: "Erster Weltkrieg", language: "German" },
    { term: "Première Guerre mondiale", language: "French" },
    { term: "Primera Guerra Mundial", language: "Spanish" },
    { term: "Great War", note: "name used at the time" },
    { term: "WWI", matchOnly: true },
    { term: "WW1", matchOnly: true },
  ],
  [
    "World War II",
    "Second World War",
    { term: "Zweiter Weltkrieg", language: "German" },
    { term: "Seconde Guerre mondiale", language: "French" },
    { term: "Segunda Guerra Mundial", language: "Spanish" },
    { term: "WWII", matchOnly: true },
    { term: "WW2", matchOnly: true },
  ],
  [
    "rationing",
    { term: "food conservation", note: "American, First World War" },
    { term: "Lebensmittelkarten", language: "German", note: "ration cards" },
    { term: "rationnement", language: "French" },
    { term: "racionamiento", language: "Spanish" },
    "ration books",
  ],
  [
    "victory gardens",
    { term: "war gardens", note: "First World War" },
  ],
  [
    "propaganda",
    { term: "psychological warfare", note: "military records, Second World War on" },
    { term: "propagande", language: "French" },
  ],
  [
    "shell shock",
    { term: "war neurosis", note: "medical term of the time" },
    { term: "combat fatigue", note: "Second World War" },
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
    { term: "Spanish influenza", note: "1918–19 pandemic" },
    "influenza",
    { term: "gripe española", language: "Spanish" },
    { term: "grippe espagnole", language: "French" },
    { term: "Spanische Grippe", language: "German" },
    { term: "grippe", note: "older word for influenza, also French" },
    { term: "Spanish flu", matchOnly: true },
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
  ],
  [
    { term: "United States Colored Troops", note: "official name of Civil War units" },
    "African American soldiers",
  ],
  [
    "temperance",
    "prohibition",
    { term: "Eighteenth Amendment", note: "American" },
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
    { term: "displaced persons", note: "mostly 1940s" },
    { term: "refugiados", language: "Spanish" },
    { term: "réfugiés", language: "French" },
    { term: "Flüchtlinge", language: "German" },
  ],
  [
    "immigrants",
    "emigrants",
    { term: "inmigrantes", language: "Spanish" },
    { term: "Einwanderer", language: "German" },
    { term: "Auswanderer", language: "German", note: "people leaving" },
  ],
  [
    "immigration",
    "emigration",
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
    "Japanese American incarceration",
    "Japanese American internment",
    { term: "Japanese American relocation", note: "government wording of the time" },
    { term: "War Relocation Authority", note: "agency that ran the camps" },
    { term: "Japanese internment", matchOnly: true },
  ],
  [
    "bracero",
    { term: "Mexican Farm Labor Program", note: "official name, 1942–1964" },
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

// Up to 4 suggested searches for `query`: [{ query, note }], note may be "".
// An English alternative replaces the matched words and keeps the rest of the
// search (including any year); another language is suggested on its own,
// because mixing languages finds little.
function suggest(query, groups = GROUPS) {
  const text = String(query || "").trim();
  const words = wordsOf(text);

  // Every term found in the search, longest first, so "Spanish flu" wins
  // over "flu". Overlapping and second matches in one group are dropped.
  const found = [];
  for (const group of groups) {
    const terms = group.map((t) => (typeof t === "string" ? { term: t } : t));
    for (const { term } of terms) {
      const phrase = wordsOf(term);
      const at = findPhrase(words, phrase);
      if (at >= 0) found.push({ terms, at, length: phrase.length });
    }
  }
  found.sort((a, b) => b.length - a.length || a.at - b.at);
  const matches = [];
  for (const match of found) {
    const clashes = matches.some((m) =>
      m.terms === match.terms || (match.at < m.at + m.length && m.at < match.at + match.length));
    if (!clashes) matches.push(match);
  }

  // The possible searches for each match, in the order the group lists them.
  const lists = matches.map(({ terms, at, length }) => {
    const before = text.slice(0, words[at].start);
    const after = text.slice(words[at + length - 1].end);
    const rest = [words.slice(0, at), words.slice(at + length)];
    const typed = words.slice(at, at + length);
    return terms
      .filter((t) => {
        const phrase = wordsOf(t.term);
        // Not what was typed, and not something the rest already says.
        return !t.matchOnly && !sameSearch(phrase, typed) && rest.every((part) => findPhrase(part, phrase) < 0);
      })
      .map((t) => ({
        query: t.language ? t.term : before + t.term + after,
        note: [t.language, t.note].filter(Boolean).join(", "),
      }));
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

module.exports = { suggest, GROUPS, wordsOf, MOST_SUGGESTIONS };
