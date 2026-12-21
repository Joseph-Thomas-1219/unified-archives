// folders.js — small helpers for folders, file-code titles and newspaper pages.
// They need no internet, so tests/folders-check.js can test them on their own.

// ---------- Titles that are only a file code ----------
// The National Archives names many folders by their file number, which says
// nothing to a reader: "232-101 THRU 232-139 (1 of 4)" or
// "760c.6215/681 THRU 760c.64/52". Real words in a title ("Incoming
// Executive: State, Secretary") make it readable, so those are left alone.
// Words that only belong to file codes (and don't count as "real" words):
const FILE_CODE_WORDS = new Set([
  "thru", "through", "of", "part", "vol", "volume", "section", "general", "file", "files",
  "number", "numbers", "no", "box", "folder", "book", "item", "to", "and",
]);

function looksLikeFileCode(title) {
  if (typeof title !== "string") return false;
  const text = title.trim();
  if (!text) return false;
  // Words of four or more letters that aren't code words (760c has digits,
  // so it isn't one either).
  const realWords = (text.match(/[A-Za-z]+/g) || []).filter(
    (word) => word.length >= 4 && !FILE_CODE_WORDS.has(word.toLowerCase())
  );
  // A code has numbers in it and no real words.
  return /\d/.test(text) && realWords.length === 0;
}

// ---------- Long titles that run from the whole down to the part ----------
// The Library writes manuscript folders as "Collection; series; folder": the
// part that says what the folder holds comes last. Returns { main, from } with
// the last parts as the main line and the first part as "from", or null if
// the title is short or has no such parts.
const LONG_TITLE = 80;
function splitLongTitle(title) {
  if (typeof title !== "string" || title.length <= LONG_TITLE) return null;
  const parts = title.split("; ").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 3) return null;
  return { main: parts.slice(1).join("; "), from: parts[0] };
}

// ---------- Newspaper pages ----------
// "Image 12 of The evening world (New York, N.Y.), November 5, 1918"
//   -> "The Evening World (New York, N.Y.), November 5, 1918, page 12"
const SMALL_WORDS = new Set(["and", "of", "the", "for", "in", "on", "a", "an", "to", "&"]);

// Capitalizes words written all in lowercase; words that already have a
// capital letter ("N.Y.", "American") stay as they are.
function titleCaseName(name) {
  return name
    .split(" ")
    .map((word, i) => {
      if (word !== word.toLowerCase()) return word;
      if (i > 0 && SMALL_WORDS.has(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}

function rewriteNewspaperTitle(title) {
  if (typeof title !== "string") return title;
  const match = title.match(/^Image (\d+) of (.+)$/);
  if (!match) return title;
  const rest = match[2];
  const paren = rest.indexOf(" (");
  const fixed = paren > 0 ? titleCaseName(rest.slice(0, paren)) + rest.slice(paren) : rest;
  return `${fixed}, page ${match[1]}`;
}

// ---------- Folder labels ----------
// "Folder of 24 pages", or "Folder of many pages" once there are 100 or more
// (the Archives stops counting somewhere past 1,000 anyway).
function folderLabel(pageCount) {
  if (!Number.isInteger(pageCount) || pageCount < 2) return null;
  return pageCount >= 100 ? "Folder of many pages" : `Folder of ${pageCount} pages`;
}

module.exports = { looksLikeFileCode, splitLongTitle, rewriteNewspaperTitle, titleCaseName, folderLabel };
