// relevance.js — decides the order of search results.
//
// Each result gets points from a few signals, then the archives' lists are
// merged fairly. Everything is computed from information the archives already
// send with each result (title, subject headings, description, type, date),
// so ranking adds no extra requests.
//
// The point values are all in WEIGHTS below. They were tuned on the six test
// searches in tests/relevance-check.js, so change them there and re-run the
// test to see the effect.

const { yearRange } = require("./dates");

const WEIGHTS = {
  // Your whole search as a phrase ("black panther") is the strongest sign
  // that a record is ABOUT the topic, especially in its subject headings.
  phraseInSubjects: 4,
  phraseInTitle: 3,
  phraseInDescription: 1.5,
  // Share of your search words found anywhere in the record (0 to 1), times this.
  wordCoverage: 2,
  // Your search included a kind of material ("letters", "photographs", ...)
  // and this record is that kind.
  genreMatch: 2,
  // Looks like a primary source: manuscripts, newspapers, photos, recordings,
  // or subject headings like "Correspondence" or "Pamphlets".
  primarySource: 1,
  // Web pages and event listings are about sources, not sources themselves.
  webPage: -2,
  // Dated well outside the period most strong matches come from.
  outsidePeriod: -3,
  // A book, text, recording, film or web page made well AFTER that period is
  // probably about it (a lecture, a history, a retrospective), so it loses a
  // little more on top of outsidePeriod. Photos and manuscripts don't.
  laterSecondary: -2,
  // A small share of credit for the archive's own ranking, which is still useful.
  archiveRank: 1,
};

// How far outside the core period (in years) a date can be before it counts as "outside".
const PERIOD_MARGIN_YEARS = 15;
// At most this many of the top 10 cards may come from one institution.
const TOP_10_PER_INSTITUTION = 3;
// Every archive gets at least this many cards in the first round, even if it
// has no strong matches (e.g. Danish photos titled "Kvindetog" for
// "suffrage parade"), so no archive disappears from the top of the list.
const FAIR_SHARE = 2;
// ...but only partial matches scoring at least this much get that guaranteed
// slot, so a poor match (a 2018 French text for "gold rush letters") isn't
// pushed up just to fill it.
const FAIR_SHARE_MIN_SCORE = 2;
// A mix of formats near the top: within the first VARIETY_TOP cards, no more
// than two of the same kind in a row while a good match of another kind is
// waiting. Archives hold far more photos than documents, so without this the
// top 20 for "mexican revolution" was all images, and the first strong text
// match sat at #28. "Good" = a strong match scoring at least VARIETY_MIN_SCORE
// and not dated far outside the period, so a weak, off-topic or much later
// document isn't pulled up just for variety.
const VARIETY_TOP = 20;
const VARIETY_MIN_SCORE = 4;

// Common words that carry no topic. English, Spanish and a few French/German.
const SKIP_WORDS = new Set([
  "the", "of", "and", "or", "in", "on", "at", "by", "a", "an", "to", "for", "with", "from",
  "el", "la", "los", "las", "de", "del", "y", "en", "un", "una",
  "le", "les", "des", "du", "et", "der", "die", "das", "und",
]);

// Words that describe a KIND of material rather than a topic. In
// "gold rush letters", "letters" means "I want letters", so we match the
// topic "gold rush" and give a bonus to records that are letters.
//   words: how a searcher might write it (after simplifying, see stem())
//   cues:  words in a record's title, subjects or format that show it's that kind
//   types: our type labels that count as that kind
const GENRES = [
  { words: ["letter", "correspondence"], cues: ["letter", "correspondence"], types: ["Manuscript"] },
  { words: ["diary", "journal"], cues: ["diary", "journal"], types: ["Manuscript"] },
  { words: ["photograph", "photo", "picture"], cues: ["photograph", "photo", "negative", "print"], types: ["Image"] },
  { words: ["newspaper", "periodical"], cues: ["newspaper", "periodical"], types: ["Newspaper", "Periodical"] },
  { words: ["map"], cues: ["map", "atlas"], types: ["Map"] },
  { words: ["speech", "oration"], cues: ["speech", "oration", "address"], types: [] },
  { words: ["interview"], cues: ["interview", "oral"], types: ["Audio"] },
  { words: ["pamphlet", "broadside", "flyer", "leaflet"], cues: ["pamphlet", "broadside", "flyer", "leaflet"], types: [] },
  { words: ["poster"], cues: ["poster", "broadside"], types: [] },
  { words: ["recording"], cues: ["recording", "sound"], types: ["Audio"] },
  { words: ["film", "newsreel", "video"], cues: ["film", "newsreel", "video"], types: ["Film/Video"] },
];
const GENRE_WORDS = new Set(GENRES.flatMap((g) => g.words));

// Types that are usually primary sources, and subject words that signal one.
const PRIMARY_TYPES = new Set(["Manuscript", "Newspaper", "Periodical", "Image", "Audio", "Film/Video", "Map", "Sheet music"]);
const PRIMARY_CUES = new Set([
  "correspondence", "letter", "diary", "manuscript", "source", "pamphlet", "broadside", "poster",
  "flyer", "leaflet", "speech", "interview", "photograph", "negative", "scrapbook", "ephemera",
]);
const WEB_TYPES = new Set(["Web page", "Web archive", "Event", "Interactive"]);
// Kinds of material that, when made long after the period, are usually ABOUT it.
const SECONDARY_IF_LATER = new Set(["Book", "Text", "Audio", "Film/Video", "Web page", "Web archive"]);
// For working out the period: types usually made AT the time (photos,
// manuscripts, newspapers), not recordings or books often made later.
const PERIOD_TYPES = new Set(["Image", "Manuscript", "Newspaper", "Periodical", "Map"]);

// ---------- Turning text into comparable words ----------

// Lowercase and remove accents, so "Revolución" matches "revolucion".
function plain(text) {
  return String(text).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}

// Simplify plurals so singular and plural match: panthers -> panther,
// diaries -> diary, speeches -> speech. Applied to searches AND records.
function stem(word) {
  if (word.length > 4 && word.endsWith("ies")) return word.slice(0, -3) + "y";
  if (word.length > 4 && /(ch|sh|x|ss)es$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

function words(text) {
  return (plain(text || "").match(/[\p{L}\p{N}]+/gu) || []).map(stem);
}

// Does `phrase` (a list of words) appear, in order, inside `list`?
function containsPhrase(list, phrase) {
  if (phrase.length === 0) return false;
  for (let i = 0; i + phrase.length <= list.length; i++) {
    if (phrase.every((w, j) => list[i + j] === w)) return true;
  }
  return false;
}

// ---------- Understanding the search ----------

// Splits a search into its topic words and any kinds of material it asks for.
//   "gold rush letters" -> topic ["gold", "rush"], genres [letters]
function readSearch(query) {
  const all = words(query).filter((w) => !SKIP_WORDS.has(w));
  const topic = all.filter((w) => !GENRE_WORDS.has(w));
  const genres = GENRES.filter((g) => g.words.some((w) => all.includes(w)));
  // A search that is ONLY a kind of material ("letters") is its own topic.
  return { topic: topic.length ? topic : all, genres };
}

// ---------- Scoring one result ----------

// Returns the points for one result and its tier:
//   "strong": your whole search phrase appears in its title, subjects or description
//             (and it isn't a web page)
//   "other":  some of your words appear, or it's a newspaper page (those match
//             inside their text, which the archives don't send us)
//   "weak":   none of your words appear anywhere we can see
function scoreResult(item, search, position, listLength) {
  const titleWords = words(item.title);
  const subjectWordLists = (item.subjects || []).map(words);
  const allSubjectWords = subjectWordLists.flat();
  const descriptionWords = words(item.description);
  const formatWords = words((item.formats || []).join(" "));
  const everything = new Set([...titleWords, ...allSubjectWords, ...descriptionWords, ...words(item.creator)]);

  const inSubjects = subjectWordLists.some((list) => containsPhrase(list, search.topic));
  const inTitle = containsPhrase(titleWords, search.topic);
  const inDescription = containsPhrase(descriptionWords, search.topic);
  const coverage = search.topic.filter((w) => everything.has(w)).length / search.topic.length;

  let score = 0;
  if (inSubjects) score += WEIGHTS.phraseInSubjects;
  if (inTitle) score += WEIGHTS.phraseInTitle;
  if (inDescription) score += WEIGHTS.phraseInDescription;
  score += WEIGHTS.wordCoverage * coverage;

  // Kind of material asked for in the search.
  const cueWords = new Set([...titleWords, ...allSubjectWords, ...formatWords]);
  const isAskedGenre = search.genres.some(
    (g) => g.types.includes(item.type) || g.cues.some((c) => cueWords.has(c))
  );
  if (isAskedGenre) score += WEIGHTS.genreMatch;

  // Primary source or web page.
  const looksPrimary = PRIMARY_TYPES.has(item.type) || [...cueWords].some((w) => PRIMARY_CUES.has(w));
  if (looksPrimary) score += WEIGHTS.primarySource;
  if (WEB_TYPES.has(item.type)) score += WEIGHTS.webPage;

  // A little credit for the archive's own order (1 for its first result, near 0 for its last).
  score += WEIGHTS.archiveRank * (1 - position / Math.max(1, listLength));

  // Web pages describe sources rather than being sources, so even a perfect
  // title match doesn't put them in the top tier.
  const phraseFound = inSubjects || inTitle || inDescription;
  let tier = "weak";
  if (phraseFound && !WEB_TYPES.has(item.type)) tier = "strong";
  else if (coverage > 0 || item.type === "Newspaper") tier = "other";
  return { score, tier };
}

// ---------- The period signal ----------

// Works out the core period of the topic from the strong matches, then
// lowers results dated far outside it. Uses the middle half of their years,
// so one wrongly dated record can't move it. Skipped when the searcher has
// set their own dates (they've already chosen the period).
function applyPeriod(items, range) {
  if (range.from || range.to) return null;

  const middleYear = (item) => {
    const years = yearRange(item.date);
    return years ? (years.start + years.end) / 2 : null;
  };
  const yearsOf = (list) => list.map(middleYear).filter((y) => y != null).sort((a, b) => a - b);

  const strong = items.filter((item) => item.tier === "strong");
  let years = yearsOf(strong.filter((item) => PERIOD_TYPES.has(item.type)));
  if (years.length < 4) years = yearsOf(strong); // not enough photos/manuscripts: use all strong matches
  if (years.length < 4) return null; // too little to go on

  const core = {
    start: Math.round(years[Math.floor(years.length * 0.25)]),
    end: Math.round(years[Math.floor(years.length * 0.75)]),
  };

  for (const item of items) {
    const itemYears = yearRange(item.date);
    if (!itemYears) continue; // undated: no penalty
    const before = itemYears.end < core.start - PERIOD_MARGIN_YEARS;
    const after = itemYears.start > core.end + PERIOD_MARGIN_YEARS;
    if (before || after) {
      item.score += WEIGHTS.outsidePeriod;
      item.outsidePeriod = true; // never pulled up for variety (see mixFormats)
    }
    if (after && SECONDARY_IF_LATER.has(item.type)) item.score += WEIGHTS.laterSecondary;
  }
  return core;
}

// ---------- Merging the archives fairly ----------

// Each archive's list is already sorted by score. Three rounds, each taking
// turns across archives:
//   1. strong matches, plus each archive's best partial matches if it has
//      fewer than FAIR_SHARE strong ones (so every archive shows up near the top)
//   2. the rest of the partial matches
//   3. results that match none of your words
// Nothing is removed.
function mergeFairly(lists, takeTurns) {
  const rounds = [[], [], []];
  for (const list of lists) {
    const strong = list.filter((item) => item.tier === "strong");
    const other = list.filter((item) => item.tier === "other");
    const weak = list.filter((item) => item.tier === "weak");
    const promoted = other
      .filter((item) => item.score >= FAIR_SHARE_MIN_SCORE)
      .slice(0, Math.max(0, FAIR_SHARE - strong.length));
    rounds[0].push([...strong, ...promoted]);
    rounds[1].push(other.filter((item) => !promoted.includes(item)));
    rounds[2].push(weak);
  }
  return limitPerInstitution(mixFormats(rounds.flatMap((round) => takeTurns(round))));
}

// See VARIETY_TOP above. Walks down the list; when the last two cards are the
// same kind, it brings up the next good card of a different kind instead.
function mixFormats(list) {
  const kind = (item) => item.type || "Other";
  // Not pulled up: weak matches, and anything dated far outside the topic's
  // period (a 2016 lecture or 2022 handouts for "mexican revolution").
  const isGood = (item) => item.tier === "strong" && item.score >= VARIETY_MIN_SCORE && !item.outsidePeriod;
  const pending = [...list];
  const result = [];
  while (pending.length) {
    const lastTwo = result.slice(-2).map(kind);
    if (result.length < VARIETY_TOP && lastTwo.length === 2 && lastTwo[0] === lastTwo[1]) {
      const different = pending.findIndex((item) => kind(item) !== lastTwo[0] && isGood(item));
      if (different > 0) {
        result.push(pending.splice(different, 1)[0]);
        continue;
      }
    }
    result.push(pending.shift());
  }
  return result;
}

// Variety at the top: if one institution already has 3 of the top 10, its
// next cards wait until after the top 10.
function limitPerInstitution(list) {
  const top = [];
  const waiting = [];
  const counts = {};
  for (const item of list) {
    const name = item.institution || "";
    if (top.length < 10 && (counts[name] || 0) >= TOP_10_PER_INSTITUTION) {
      waiting.push(item);
      continue;
    }
    if (top.length < 10) counts[name] = (counts[name] || 0) + 1;
    top.push(item);
  }
  // Put the waiting cards right after the top 10, in their original order.
  return [...top.slice(0, 10), ...waiting, ...top.slice(10)];
}

// Sort one archive's list: strong matches first, then by points.
function sortByScore(list) {
  const tierOrder = { strong: 0, other: 1, weak: 2 };
  return [...list].sort((a, b) => tierOrder[a.tier] - tierOrder[b.tier] || b.score - a.score);
}

module.exports = { readSearch, scoreResult, applyPeriod, sortByScore, mergeFairly, WEIGHTS };
