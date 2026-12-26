// passages.js — the lines of a newspaper page where the search words appear.
//
// The Library of Congress finds newspaper pages by the words printed on them,
// but its search results don't say where on the page those words are. Its text
// service does: given a page and some words, it answers with a "snippet" of
// the text around them. This file writes the question and tidies the answer;
// server.js does the asking (see addPassages there).
// (loc.gov/apis/micro-services/text-services/)
//
// A computer read these pages from old scans, so passages have misspellings
// and broken words. They are shown as the Library sends them.

const TEXT_SERVICE = "https://tile.loc.gov/text-services/word-coordinates-service";
// The service takes several pages at once, but one page it can't read spoils
// the whole request, so we ask in small groups.
const PAGES_PER_REQUEST = 5;
const PASSAGE_LETTERS = 320; // about three lines on a wide screen; the Library sends about 700
const MOST_LETTERS = 5000; // far more than it ever sends; keeps odd answers from slowing the site
const LETTERS_BEFORE = 70; // how many of PASSAGE_LETTERS come before the first matched word

// Where the scanned text of a search result's page is kept, or null. The
// Library gives an address holding it; only the page's name is taken from that.
function pageFile(result) {
  try {
    const file = new URL(result.word_coordinates_url).searchParams.get("segment");
    return /^\/service\/[\w./-]+\.xml$/.test(file) && !file.includes("..") ? file : null;
  } catch {
    return null; // no address, or not one we can read
  }
}

// The addresses to ask, for these pages and search words.
function passageUrls(files, query) {
  const urls = [];
  for (let i = 0; i < files.length; i += PAGES_PER_REQUEST) {
    const url = new URL(TEXT_SERVICE);
    for (const file of files.slice(i, i + PAGES_PER_REQUEST)) {
      url.searchParams.append("segment", file);
      url.searchParams.append("format", "alto_xml"); // the Library's name for how newspaper text is stored
    }
    url.searchParams.set("q", query);
    url.searchParams.set("relevant_snippet", "1");
    urls.push(url);
  }
  return urls;
}

// Reads the Library's answer for one page. Returns null if there is no passage, or
//   passage: what the card shows, cut into pieces: plain text, a matched word,
//            plain text, a matched word, ... (every second piece is a match)
//   text:    everything the Library sent, for ranking
//   counts:  how many times each matched word is on the whole page, for ranking
function readPassage(answer) {
  const snippet = answer && answer.relevant_snippet;
  if (typeof snippet !== "string") return null;
  // The Library marks matched words like this: [[tag]]parade[[/tag]]
  const pieces = snippet.slice(0, MOST_LETTERS).replace(/\s+/g, " ").replace(/^[ .]+|[ .]+$/g, "").split(/\[\[tag\]\](.*?)\[\[\/tag\]\]/);
  if (pieces.length < 3) return null; // nothing marked
  const counts = new Map(
    Object.entries(answer.searchTerms || {}).map(([word, places]) => [word, Array.isArray(places) ? places.length : 0])
  );
  return { passage: shorten(pieces), text: pieces.join(""), counts };
}

// Cuts a long passage down to the part with the most of the search words.
function shorten(pieces) {
  const text = pieces.join("");
  // Where each matched word starts and ends in the text.
  const matches = [];
  let at = 0;
  pieces.forEach((piece, i) => {
    if (i % 2) matches.push({ start: at, end: at + piece.length, word: piece.toLowerCase() });
    at += piece.length;
  });

  // Try starting a little before each match, and keep the start that shows the
  // most different words, then the most matches. On a tie, the earliest.
  let best = null;
  for (const first of matches) {
    let start = Math.max(0, first.start - LETTERS_BEFORE);
    let end = Math.min(text.length, start + PASSAGE_LETTERS);
    // Don't begin or end in the middle of a word.
    const space = text.indexOf(" ", start);
    if (start > 0) start = space >= 0 && space < first.start ? space + 1 : first.start;
    if (end < text.length) end = Math.max(first.end, text.lastIndexOf(" ", end));
    const shown = matches.filter((m) => m.start >= start && m.end <= end);
    const different = new Set(shown.map((m) => m.word)).size;
    if (!best || different > best.different || (different === best.different && shown.length > best.shown.length)) {
      best = { start, end, shown, different };
    }
  }

  const result = [];
  let from = best.start;
  for (const match of best.shown) {
    result.push(text.slice(from, match.start), text.slice(match.start, match.end));
    from = match.end;
  }
  result.push(text.slice(from, best.end));
  return result;
}

module.exports = { pageFile, passageUrls, readPassage };
