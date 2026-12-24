// relevance.js — decides the order of search results.
//
// Each result gets points from a few signals, then the archives' lists are
// merged fairly. Everything is computed from information the archives already
// send with each result (title, subject headings, description, type, date, and
// for newspaper pages the lines around your words), so ranking adds no extra
// requests.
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
  phraseInDescription: 1.5, // near its start, where it says what the item is
  passingMention: 0.5, // further into a long description (see OPENING_WORDS)
  // A newspaper page about the topic, not only a passing mention of it (see
  // pageMentions). Pages that mention it more get more of this, up to all of it.
  phraseOnPage: 1.5,
  // Share of your search words found in the title or subjects (0 to 1), times
  // this: those parts say what a record is ABOUT, wherever the words stand.
  // (With wordCoverage: 2 points for words in the headings, 1 for elsewhere.)
  wordsInHeadings: 1,
  // Share of your search words found anywhere in the record (0 to 1), times this.
  wordCoverage: 1,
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

// A description's first words work like a caption: they say what the item is.
// A phrase that only turns up later is a passing mention (a newsreel's long
// shot list with one scene of munitions workers), so it doesn't make a strong
// match. Short descriptions are all "opening".
const OPENING_WORDS = 40;

// A newspaper page holds thousands of words on dozens of subjects, so finding
// yours there says little. A page counts as about the topic when the words
// stand together AND each of them is printed at least PAGE_MENTIONS times. (A
// report on "cattle rustling" has each word at least twice; a land
// advertisement has "dust storm" once.) From PAGE_MENTIONS_FULL times, it gets
// all of WEIGHTS.phraseOnPage.
const PAGE_MENTIONS = 2;
const PAGE_MENTIONS_FULL = 4;

// The Library sends 20 newspaper pages, and for some searches most of them are
// strong matches. Only the best few join the first round; the others compete on
// points with the partial matches, so photos and letters aren't crowded out.
const PAGES_IN_FIRST_ROUND = 3;

// How far outside the core period (in years) a date can be before it counts as "outside".
const PERIOD_MARGIN_YEARS = 15;
// A strong match dated more than this many years from the core period is
// probably about another period (the 1820 "Memoirs of the Mexican
// Revolution", about Mexico's war of independence, for a 1913-1915 core), so
// it waits for round 2 in mergeFairly. Between PERIOD_MARGIN_YEARS and this,
// it only loses points: the core period is a guess, and for a topic with no
// single period ("volador", core 1935-1947) a 1908 photo of Mexico City's
// Volador market is still one of the best matches.
const FAR_OUTSIDE_YEARS = 30;
// At most this many cards from one institution in each block of BLOCK_SIZE
// cards, for the first INSTITUTION_CAP_BLOCKS blocks (cards 1-50). See
// limitPerInstitution.
const PER_INSTITUTION_PER_BLOCK = 3;
const BLOCK_SIZE = 10;
const INSTITUTION_CAP_BLOCKS = 5;
// An archive with fewer than this many strong matches may fill the gap in
// the first round with its best partial matches, so it doesn't disappear
// from the top of the list...
const FAIR_SHARE = 2;
// ...but only with partial matches that have all your search words in their
// title or subjects and score at least this much, so a poor match isn't
// pushed up just to fill the slot (see canFillFairShare). An archive with no
// such matches simply appears further down.
const FAIR_SHARE_MIN_SCORE = 2;
// An archive with NOTHING in round 1 still gets one card, placed just after
// round 1: its best partial match that has at least one search word in its
// title or subjects and scores at least this much (see fallbackCard). For
// "suffrage parade" this brings in Europeana's Danish "parade of buses for the
// women's election" instead of leaving Europeana out of the top 20, while an
// Italian newsreel whose title has none of the words still can't get in.
const FALLBACK_MIN_SCORE = 3;
// Partial matches scoring below this wait until after the other partial
// matches, with the results that match none of your words (round 3 in
// mergeFairly). A 2018 French text scoring -2.5 for "gold rush letters"
// was #9 before this.
const ROUND_TWO_MIN_SCORE = 0;
// A mix of formats near the top: within the first VARIETY_TOP cards, no more
// than two of the same kind in a row while a good match of another kind is
// waiting. Archives hold far more photos than documents, so without this the
// top 20 for "mexican revolution" was all images, and the first strong text
// match sat at #28. "Good" = a strong match scoring at least VARIETY_MIN_SCORE
// and not dated far outside the period, so a weak, off-topic or much later
// document isn't pulled up just for variety. It also needs your search words in
// its title or subjects, so a film that only mentions the topic isn't either.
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
// "Document" and "Drawing": the National Archives' unpublished government records
// (letters, reports, petitions, case files) and architectural drawings.
const PRIMARY_TYPES = new Set(["Manuscript", "Document", "Newspaper", "Periodical", "Image", "Audio", "Film/Video", "Map", "Sheet music", "Drawing", "Poster"]);
const PRIMARY_CUES = new Set([
  "correspondence", "letter", "diary", "manuscript", "source", "pamphlet", "broadside", "poster",
  "flyer", "leaflet", "speech", "interview", "photograph", "negative", "scrapbook", "ephemera",
]);
const WEB_TYPES = new Set(["Web page", "Web archive", "Event", "Interactive"]);
// Kinds of material that, when made long after the period, are usually ABOUT it.
const SECONDARY_IF_LATER = new Set(["Book", "Text", "Audio", "Film/Video", "Web page", "Web archive"]);
// For working out the period: types usually made AT the time (photos,
// manuscripts, newspapers), not recordings or books often made later.
const PERIOD_TYPES = new Set(["Image", "Manuscript", "Document", "Newspaper", "Periodical", "Map"]);

// The same word in English and Spanish (after simplifying, see stem() and
// plain()). Catalogs describe records in their own language, so a Spanish
// record about "Revolución mexicana" or "Sufragio femenino" should count as
// having the words of an English search. Kept short on purpose: add pairs
// here as you notice them. Used for the word checks, not for phrase matches.
const WORD_EQUIVALENTS = [
  ["suffrage", "sufragio"],
  ["revolution", "revolucion"],
  ["mexican", "mexicano", "mexicana"],
  ["independence", "independencia"],
];
const EQUIVALENTS_OF = new Map(
  WORD_EQUIVALENTS.flatMap((group) => group.map((word) => [word, group]))
);

// Is `word` (or its English/Spanish equivalent) in this set of words?
function hasWord(wordSet, word) {
  return (EQUIVALENTS_OF.get(word) || [word]).some((w) => wordSet.has(w));
}

// ---------- Different endings of the same word ----------
// "recruitment" and "recruiting", "immigrant" and "immigration": the same
// beginning with a different common ending. Cautious on purpose:
//   - the shared beginning must be at least ROOT_LETTERS long, so "organ" and
//     "organize", or "nation" and "nature", stay apart (and so do short pairs
//     like "work" and "worker");
//   - only these English endings count;
//   - NOT_RELATED lists words whose root means something else.
// Used only for finding single words, never for matching your whole phrase,
// and worth less than the exact word (RELATED_WORTH).
const ROOT_LETTERS = 6;
const RELATED_WORTH = 0.75;
const ENDINGS = ["ation", "ment", "ing", "ion", "ant", "ed", "er"]; // longest first
const NOT_RELATED = new Set(["department", "information", "reformation"]);
function rootOf(word) {
  if (NOT_RELATED.has(word)) return word;
  const ending = ENDINGS.find((e) => word.endsWith(e) && word.length - e.length >= ROOT_LETTERS);
  return ending ? word.slice(0, -ending.length) : word;
}

// How well a record's words cover one search word: 1 for the word itself (or
// its Spanish equivalent), RELATED_WORTH for a related form, 0 for neither.
// `roots` is the set of rootOf() for every word in `wordSet`.
function wordMatch(wordSet, roots, word) {
  if (hasWord(wordSet, word)) return 1;
  return word.length >= ROOT_LETTERS && roots.has(rootOf(word)) ? RELATED_WORTH : 0;
}

// The share of the search words found, from 0 to 1. With no search words at
// all it is 0, so the score stays a number and sorting still works.
function shareFound(wordSet, topic) {
  if (!topic.length) return 0;
  const roots = new Set([...wordSet].map(rootOf));
  return topic.reduce((sum, word) => sum + wordMatch(wordSet, roots, word), 0) / topic.length;
}

// ---------- Turning text into comparable words ----------

// Lowercase and remove accents, so "Revolución" matches "revolucion".
// "NFD" splits "ó" into "o" plus a separate accent mark; the accent marks
// all sit in the Unicode block U+0300 to U+036F, so removing that block
// leaves the plain letters.
function plain(text) {
  return String(text).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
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
  return phrasePosition(list, phrase) >= 0;
}

// Where `phrase` first starts inside `list` (0 = at the very start), or -1.
function phrasePosition(list, phrase) {
  if (phrase.length === 0) return -1;
  for (let i = 0; i + phrase.length <= list.length; i++) {
    if (phrase.every((w, j) => list[i + j] === w)) return i;
  }
  return -1;
}

// ---------- Understanding the search ----------

// Splits a search into its topic words and any kinds of material it asks for.
//   "gold rush letters" -> topic ["gold", "rush"], genres [letters]
function readSearch(query) {
  const allWords = words(query);
  // Years typed in the search ("1918 flu") say WHEN the visitor wants the
  // topic from. They are kept apart from the topic words, so a record doesn't
  // count as a match just because "1915" sits inside a span like "1915-1967"
  // (applyPeriod uses them to lean the ranking toward that period instead).
  // A search that is only a year ("1918") keeps it as a word, so there is
  // still something to match.
  const isYear = (w) => /^\d{4}$/.test(w) && Number(w) >= 1000 && Number(w) <= 2100;
  const years = allWords.filter(isYear).map(Number);
  const raw = allWords.some((w) => !isYear(w)) ? allWords.filter((w) => !isYear(w)) : allWords;
  // A search made only of common words ("the", "de la") keeps them, so
  // there is still something to match.
  const kept = raw.filter((w) => !SKIP_WORDS.has(w));
  const all = kept.length ? kept : raw;
  const topic = all.filter((w) => !GENRE_WORDS.has(w));
  const genres = GENRES.filter((g) => g.words.some((w) => all.includes(w)));
  // A search that is ONLY a kind of material ("letters") is its own topic.
  // A search with no words at all ("!!!") has an empty topic; scoreResult
  // handles that.
  return { topic: topic.length ? topic : all, genres, years };
}

// ---------- Newspaper pages ----------

// How often a newspaper page mentions the topic: the count of whichever search
// word is printed least, or 0 if that is below PAGE_MENTIONS or the words don't
// stand together. `pageMatch` comes from the Library's text service (see
// passages.js): the text around the words, and how many times each is on the
// page. A one-word search has no words to stand together, so it always gets 0.
function pageMentions(pageMatch, topic) {
  if (!pageMatch || topic.length < 2) return 0;
  const text = words(pageMatch.text).filter((w) => !SKIP_WORDS.has(w));
  if (!containsPhrase(text, topic)) return 0;
  const counted = topic.filter((w) => w.length > 1); // the Library doesn't count initials ("Ida B. Wells")
  if (counted.length === 0) return 0; // only initials ("I.W.W."): nothing to count
  const least = Math.min(...counted.map((w) => timesOnPage(pageMatch, w)));
  return least >= PAGE_MENTIONS ? least : 0;
}

// How many times a search word is on the page, in any of its forms
// ("parade" and "parades").
function timesOnPage(pageMatch, word) {
  let times = 0;
  for (const [printed, count] of pageMatch.counts) {
    if (hasWord(new Set(words(printed)), word)) times += count;
  }
  return times;
}

// ---------- Scoring one result ----------

// Returns the points for one result, its tier, and allWordsInTitleOrSubjects
// (used by mergeFairly, see canFillFairShare). Tiers:
//   "strong": your whole search phrase appears in its title, its subjects or the
//             opening of its description (and it isn't a web page), or it's a
//             newspaper page about the topic (see pageMentions)
//   "other":  some of your words appear, or the phrase only turns up far into
//             a long description, or it's any other newspaper page
//             (those are found by words inside their text)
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
  const describedAt = phrasePosition(descriptionWords, search.topic);
  const inOpening = describedAt >= 0 && describedAt < OPENING_WORDS;
  const mentionedLater = describedAt >= OPENING_WORDS;
  // Share of search words found (0 to 1).
  const coverage = shareFound(everything, search.topic);
  // Every search word in the title or subject headings, the parts of a record
  // that say what it is about (a long description can mention anything).
  // Related forms count here ("Recruiting" for "recruitment").
  const headingWords = new Set([...titleWords, ...allSubjectWords]);
  const headingRoots = new Set([...headingWords].map(rootOf));
  const inHeadings = (w) => wordMatch(headingWords, headingRoots, w) > 0;
  const allWordsInTitleOrSubjects = search.topic.length > 0 && search.topic.every(inHeadings);
  const someWordInTitleOrSubjects = search.topic.some(inHeadings);
  const headingShare = shareFound(headingWords, search.topic);

  let score = 0;
  if (inSubjects) score += WEIGHTS.phraseInSubjects;
  if (inTitle) score += WEIGHTS.phraseInTitle;
  if (inOpening) score += WEIGHTS.phraseInDescription;
  const mentions = pageMentions(item.pageMatch, search.topic);
  const aboutPage = mentions > 0;
  if (aboutPage) score += WEIGHTS.phraseOnPage * Math.min(1, mentions / PAGE_MENTIONS_FULL);
  if (mentionedLater) score += WEIGHTS.passingMention;
  score += WEIGHTS.wordCoverage * (aboutPage ? 1 : coverage); // all the words are on such a page
  score += WEIGHTS.wordsInHeadings * headingShare;

  // Kind of material asked for in the search.
  const cueWords = new Set([...titleWords, ...allSubjectWords, ...formatWords]);
  // (A description that opens "German propaganda poster..." says so too.)
  const openingWords = new Set(descriptionWords.slice(0, OPENING_WORDS));
  const isAskedGenre = search.genres.some(
    (g) => g.types.includes(item.type) || g.cues.some((c) => cueWords.has(c) || openingWords.has(c))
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
  const phraseFound = inSubjects || inTitle || inOpening || aboutPage;
  let tier = "weak";
  if (phraseFound && !WEB_TYPES.has(item.type)) tier = "strong";
  else if (coverage > 0 || item.type === "Newspaper") tier = "other";
  return { score, tier, aboutPage, allWordsInTitleOrSubjects, someWordInTitleOrSubjects };
}

// ---------- The period signal ----------

// Works out the core period of the topic from the strong matches, then
// lowers results dated far outside it. Uses the middle half of their years,
// so one wrongly dated record can't move it. Skipped when the searcher has
// set their own dates (they've already chosen the period). A year typed in
// the search ("1918 flu") is used as the period instead of the guess.
function applyPeriod(items, range, typedYears) {
  if (range.from || range.to) return null;
  const typed = typedYears && typedYears.length
    ? { start: Math.min(...typedYears), end: Math.max(...typedYears), typed: true }
    : null;

  const middleYear = (item) => {
    const years = yearRange(item.date);
    return years ? (years.start + years.end) / 2 : null;
  };
  const yearsOf = (list) => list.map(middleYear).filter((y) => y != null).sort((a, b) => a - b);

  // Newspaper pages were printed at the time, so they help to find the period
  // (1890s pages for Ida B. Wells, not the 1940s housing project named after
  // her). Only the best few count: the Library's newspapers mostly stop in 1963,
  // and 20 pages about circus panthers would drag the Black Panther Party back.
  const votingPages = sortByScore(items.filter((item) => item.aboutPage)).slice(0, PAGES_IN_FIRST_ROUND);
  const strong = items.filter((item) => item.tier === "strong" && (!item.aboutPage || votingPages.includes(item)));
  let years = yearsOf(strong.filter((item) => PERIOD_TYPES.has(item.type)));
  if (years.length < 4) years = yearsOf(strong); // not enough photos/manuscripts: use all strong matches
  if (!typed && years.length < 4) return null; // too little to go on

  const core = typed || {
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
    // Very far away: a strong match waits for round 2 (see splitIntoRounds).
    const farBefore = itemYears.end < core.start - FAR_OUTSIDE_YEARS;
    const farAfter = itemYears.start > core.end + FAR_OUTSIDE_YEARS;
    if (farBefore || farAfter) item.farOutsidePeriod = true;
  }
  return core;
}

// ---------- Merging the archives fairly ----------

// Each archive's list is already sorted by score. It is split into rounds
// (see splitIntoRounds), and in each round the archives take turns. Between
// round 1 and round 2 comes the fallback round: one card for each archive
// that had nothing in round 1 (see fallbackCard). Each card remembers its
// round, so the institution cap can't let a card from a later round jump
// ahead (see fillBlock). Nothing is removed.
function mergeFairly(lists, takeTurns) {
  const rounds = [[], [], [], [], []]; // round 1, fallback round, round 2, round 3, folders
  for (const list of lists) {
    const [first, second, third, folders] = splitIntoRounds(list);
    const fallback = first.length ? null : fallbackCard(second);
    rounds[0].push(first);
    rounds[1].push(fallback ? [fallback] : []);
    rounds[2].push(second.filter((item) => item !== fallback));
    rounds[3].push(third);
    rounds[4].push(folders);
  }
  // Round numbers for the cap; the fallback round sits between 1 and 2.
  const ROUND_NUMBERS = [1, 1.5, 2, 3, 4];
  rounds.forEach((round, i) => round.flat().forEach((item) => { item.round = ROUND_NUMBERS[i]; }));
  return limitPerInstitution(mixFormats(rounds.flatMap((round) => takeTurns(round))));
}

// The one card an archive with nothing in round 1 gets in the fallback
// round: its best partial match with at least one search word in its title
// or subjects, scoring at least FALLBACK_MIN_SCORE. Null if none qualifies.
function fallbackCard(roundTwo) {
  return roundTwo.find(
    (item) => item.tier === "other" && item.someWordInTitleOrSubjects && item.score >= FALLBACK_MIN_SCORE
  ) || null;
}

// One archive's list, split into the three rounds:
//   1. its strong matches, plus its best partial matches if it has fewer
//      than FAIR_SHARE strong ones (so every archive shows up near the top).
//      Of the newspaper pages that are strong because of their lines, at most
//      PAGES_IN_FIRST_ROUND; the others go to round 2
//   2. strong matches held back from round 1, then the other partial matches.
//      Held back: strong matches that lost so many points that they score
//      below FAIR_SHARE_MIN_SCORE (a 2019 article for "mexican revolution"),
//      and strong matches dated more than FAR_OUTSIDE_YEARS from the period
//      (the 1820 "Memoirs of the Mexican Revolution"). They are real sources,
//      often for another period, so they still come before this archive's
//      other partial matches and before every result in round 3. (Not so for
//      newspaper pages, which take their place among the partial matches.)
//   3. partial matches scoring below ROUND_TWO_MIN_SCORE (a 2018 French text
//      scoring -2.5 for "gold rush letters"), then results that match none
//      of your words
//   4. folders of many scanned pages that match none of your words (they
//      were found only inside their scanned text), after every other weak
//      result, so they don't fill the places a single item could have had
//      (an officer's personnel file for an influenza poster search)
function splitIntoRounds(list) {
  const strong = list.filter((item) => item.tier === "strong");
  const other = list.filter((item) => item.tier === "other");
  const weakFolders = list.filter((item) => item.tier === "weak" && item.isFolder);
  const weak = list.filter((item) => item.tier === "weak" && !item.isFolder);

  const topStrong = strong.filter((item) => item.score >= FAIR_SHARE_MIN_SCORE && !item.farOutsidePeriod);
  // Newspaper pages: the best few go first. The rest (extraPages) are sorted in
  // with the partial matches, by points. They don't use up the FAIR_SHARE places.
  const firstPages = topStrong.filter((item) => item.aboutPage).slice(0, PAGES_IN_FIRST_ROUND);
  const extraPages = strong.filter((item) => item.aboutPage && !firstPages.includes(item));
  const firstRound = topStrong.filter((item) => !extraPages.includes(item));
  const heldBackStrong = strong.filter((item) => !topStrong.includes(item) && !item.aboutPage);
  const promoted = other.filter(canFillFairShare).slice(0, Math.max(0, FAIR_SHARE - (firstRound.length - firstPages.length)));
  const restOther = [...other.filter((item) => !promoted.includes(item)), ...extraPages]
    .sort((a, b) => b.score - a.score);
  const okOther = restOther.filter((item) => item.score >= ROUND_TWO_MIN_SCORE);
  const poorOther = restOther.filter((item) => item.score < ROUND_TWO_MIN_SCORE);

  return [
    [...firstRound, ...promoted],
    [...heldBackStrong, ...okOther],
    [...poorOther, ...weak],
    weakFolders,
  ];
}

// May this partial match take one of its archive's guaranteed FAIR_SHARE
// slots? Only if it has enough points AND every search word in its title or
// subject headings (in any order, e.g. "Parade for woman suffrage"). Having
// them somewhere isn't enough: an Italian newsreel about Shanghai was #2 for
// "suffrage parade" because its 25,000-character shot list mentions a
// ceremony "in suffrage of the dead" and, much later, a "military parade".
function canFillFairShare(item) {
  return item.allWordsInTitleOrSubjects && item.score >= FAIR_SHARE_MIN_SCORE;
}

// See VARIETY_TOP above. Walks down the list; when the last two cards are the
// same kind, it brings up the next good card of a different kind instead.
function mixFormats(list) {
  const kind = (item) => item.type || "Other";
  // Not pulled up: weak matches, and anything dated far outside the topic's
  // period (a 2016 lecture or 2022 handouts for "mexican revolution").
  const isGood = (item) => item.tier === "strong" && item.score >= VARIETY_MIN_SCORE &&
    !item.outsidePeriod && item.allWordsInTitleOrSubjects !== false;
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

// Variety by institution: cards 1-10, 11-20, ... up to card 50 are read as
// blocks of 10. Once one institution has 3 cards in a block, its next cards
// wait and are placed at the start of the next block, ahead of the cards
// that come after them. Without this, one museum's dozens of near-identical
// photos (Museum of Ethnography for "volador") filled the second and third
// pages. The cap counts every card, whatever its tier.
// Nothing is removed. Cards with no institution are never held back, and if
// a block can't be filled from other institutions, the waiting cards fill it.
// A held-back card can only be passed by cards from its own round or a
// better one (see mergeFairly): otherwise, when one institution had used its
// 3 cards, poor matches moved up past it (a 2018 French text and a 2002 oral
// history jumped ahead of 1850s Gold Rush letters).
// (Before: only strong matches counted, and a block could end early, so the
// blocks drifted away from cards 1-10, 11-20, ... and one institution could
// get 6 of the cards a visitor saw on one page of 10.)
function limitPerInstitution(list) {
  let pending = [...list];
  const result = [];
  while (result.length < INSTITUTION_CAP_BLOCKS * BLOCK_SIZE && pending.length) {
    const { taken, waiting } = fillBlock(pending);
    result.push(...taken);
    pending = waiting; // waiting cards keep their order and go first next time
  }
  return [...result, ...pending];
}

// Takes BLOCK_SIZE cards for one block (or all that are left), in order,
// holding back cards from an institution that already has its share in
// this block.
function fillBlock(pending) {
  const taken = [];
  const waiting = [];
  const counts = {};
  const roundOf = (item) => item.round || 1;
  for (const item of pending) {
    const name = item.institution;
    const full = taken.length >= BLOCK_SIZE;
    const overCap = name && (counts[name] || 0) >= PER_INSTITUTION_PER_BLOCK;
    // Don't let a card from a later round pass a card that is waiting.
    const behindWaiting = waiting.length > 0 && roundOf(item) > Math.min(...waiting.map(roundOf));
    if (full || overCap || behindWaiting) {
      waiting.push(item);
      continue;
    }
    if (name) counts[name] = (counts[name] || 0) + 1;
    taken.push(item);
  }
  // Too few cards from other places: the held-back cards fill the block, so
  // every block (and so every page of 10) stays exactly 10 cards long.
  while (taken.length < BLOCK_SIZE && waiting.length) taken.push(waiting.shift());
  return { taken, waiting };
}

// Sort one archive's list: strong matches first, then by points.
function sortByScore(list) {
  const tierOrder = { strong: 0, other: 1, weak: 2 };
  // A weak folder comes after the other weak results.
  const rank = (item) => tierOrder[item.tier] + (item.tier === "weak" && item.isFolder ? 1 : 0);
  return [...list].sort((a, b) => rank(a) - rank(b) || b.score - a.score);
}

module.exports = { readSearch, scoreResult, applyPeriod, sortByScore, mergeFairly, limitPerInstitution, WEIGHTS };
