// tests/collections-check.js — checks of folding large collections.
//
// Usage:  node tests/collections-check.js
// Needs no internet and no running site. It runs the real page code from
// public/index.html on hand-written results, with a tiny stand-in for the page.

const fs = require("fs");
const path = require("path");
const vm = require("vm");

let failures = 0;
function check(name, ok) {
  if (!ok) failures += 1;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}`);
}
function same(name, got, want) {
  check(`${name}: ${JSON.stringify(got)}`, JSON.stringify(got) === JSON.stringify(want));
}

const page = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
const start = page.indexOf("// ---------- Filters (the overview panel) ----------");
const end = page.indexOf("// The decade chart: one bar per decade");
check("page code found", start > 0 && end > start);
check("a new search and the empty page both fold everything again",
  page.split("openedCollections.clear()").length === 3);

function element() {
  return {
    children: [], attributes: {}, listeners: {}, text: "",
    appendChild(child) { this.children.push(child); },
    append(...parts) { parts.forEach((p) => this.children.push(p)); },
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(name, fn) { this.listeners[name] = fn; },
    focus() {},
    contains(other) { return this.children.includes(other); },
    querySelectorAll() { return []; },
    set textContent(value) { this.text = value; this.children = []; },
    get textContent() { return this.text + this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); },
    set innerHTML(value) { this.children = []; },
  };
}
const byId = {};
let closed = 0;
const sandbox = {
  document: { createElement: element, getElementById: (id) => (byId[id] = byId[id] || element()) },
  resultsBox: element(), statusLine: element(), summaryText: ", with similar items grouped.", noteText: "",
  openDetails: null, closeDetails() { closed += 1; },
  makeResultCard: (item) => Object.assign(element(), { text: item.title, card: true }),
  decadeGroup: element, setTimeout: (fn) => fn(),
};
vm.createContext(sandbox);
vm.runInContext("let allResults = [];\n" + page.slice(start, end), sandbox);
const run = (code) => vm.runInContext(code, sandbox);

// "a1".."a7" made from one collection.
const make = (prefix, n, collection, extra = {}) =>
  Array.from({ length: n }, (_, i) => ({
    title: `${prefix}${i + 1}`, collection, source: "DPLA", institution: "Some Library",
    type: "Text", languages: [], country: [], ...extra,
  }));
const show = (list) => { sandbox.list = list; run("allResults = list; showResults();"); };
// What is on screen, in order: card titles, button wording, and [hidden cards].
const screen = () => sandbox.resultsBox.children.map((c) =>
  c.card ? c.text : c.className === "folded" ? (c.hidden ? "[hidden]" : c.children.map((k) => k.text).join(" ")) : c.text);
const buttons = () => sandbox.resultsBox.children.filter((c) => c.type === "button");
const status = () => sandbox.statusLine.textContent;
const plan = (list) => { sandbox.list = list; return run("[...planFolding(list)]"); };

// ---------- The threshold and the order ----------
same("5 from a collection: nothing folded", plan([...make("a", 5, "A"), ...make("x", 1, null)]).length, 0);
const six = [...make("a", 6, "A"), ...make("x", 1, null)];
same("6: three folded", plan(six)[0][1].rest.map((i) => i.title), ["a4", "a5", "a6"]);
same("the button goes under the third", plan(six)[0][0].title, "a3");

const [a, b, x] = [make("a", 7, "A"), make("b", 2, "B"), make("x", 2, null)];
const mixed = [a[0], x[0], a[1], b[0], a[2], a[3], x[1], a[4], b[1], a[5], a[6]];
show(mixed);
same("best 3 stay where they rank", screen(),
  ["a1", "x1", "a2", "b1", "a3", "Show 4 more from A", "[hidden]", "x2", "b2"]);
same("status counts everything and says what's folded", status(),
  "Showing 11 results (4 folded under their collections), with similar items grouped.");
same("button is collapsed", buttons()[0].attributes["aria-expanded"], "false");

buttons()[0].listeners.click();
same("opened: ranked order, right there", screen(),
  ["a1", "x1", "a2", "b1", "a3", "Show fewer from this collection", "a4 a5 a6 a7", "x2", "b2"]);
same("button is expanded", buttons()[0].attributes["aria-expanded"], "true");
same("no folded note once open", status(), "Showing 11 results, with similar items grouped.");
buttons()[0].listeners.click();
same("closed again", screen()[5], "Show 4 more from A");
check("count is back", status().includes("(4 folded"));

// ---------- Which results belong together ----------
const none = (list) => plan([...list, ...make("z", 1, null)]).length;
same("same name, different archives", none([...make("a", 3, "A"), ...make("b", 3, "A", { source: "Europeana" })]), 0);
same("same name, different institutions", none([...make("a", 3, "A"), ...make("b", 3, "A", { institution: "Other" })]), 0);
same("no collection is never folded", none(make("a", 20, null)), 0);
for (const name of ["Record Group 59", "General Collections", "Villanova University Digital Collections",
  "California Revealed from Some College", "American Archive of Public Broadcasting Collection"]) {
  same(`too broad: ${name}`, none(make("a", 20, name)), 0);
}
for (const name of ["Central Decimal Files, Record Group 59", "Dime Novels", "Bain Collection"]) {
  same(`a real collection: ${name}`, none(make("a", 20, name)), 1);
}
same("a list that is all one collection", plan(make("a", 40, "A")).length, 0);

// ---------- Filters, late results, a new search ----------
const list = [...make("a", 8, "A"), ...make("m", 7, "B", { type: "Map" }), ...make("x", 1, null)];
show(list);
same("two collections", buttons().map((c) => c.text), ["Show 5 more from A", "Show 4 more from B"]);
buttons()[0].listeners.click();
same("one opened: count is the other", status().includes("(4 folded"), true);
run('toggle("type", "Map")'); // only the maps: all one collection
same("filtered to one collection: nothing folded", screen(), ["m1", "m2", "m3", "m4", "m5", "m6", "m7"]);
same("filtered status", status(), "Showing 7 of 16 results, with similar items grouped.");
run('toggle("type", "Map")');
same("opened group stays open after filters", buttons().map((c) => c.attributes["aria-expanded"]), ["true", "false"]);
run('toggle("type", "Text")');
same("folding uses only matching cards", buttons().map((c) => c.text), ["Show fewer from this collection"]);
run('clearFilters();');

show([...list, ...make("late", 3, "A")]); // late results, books and newspapers
same("opened group stays open after late results", buttons().map((c) => c.attributes["aria-expanded"]), ["true", "false"]);
check("late results join the open group", screen()[4].endsWith("late3"));

run("openedCollections.clear()"); // what a new search does
show(list);
same("a new search starts folded", buttons().map((c) => c.attributes["aria-expanded"]), ["false", "false"]);
same("counts after a new search", status(), "Showing 16 results (9 folded under their collections), with similar items grouped.");
same("filter chips still count every result",
  byId.facets.children[0].children[1].children.map((c) => c.textContent), ["Text9", "Map7"]);

// ---------- Details of a card that gets folded ----------
buttons()[0].listeners.click();
const box = sandbox.resultsBox.children[sandbox.resultsBox.children.indexOf(buttons()[0]) + 1];
sandbox.openDetails = { card: box.children[0] };
const before = closed;
buttons()[0].listeners.click();
check("folding closes that card's details", closed === before + 1);

process.exit(failures ? 1 : 0);
