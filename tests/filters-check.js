// tests/filters-check.js — checks of the "Held in" and "Hide folders" filters.
//
// Usage:  node tests/filters-check.js
// Needs no internet and no running site. It runs the real filter code from
// public/index.html on hand-written results, with a tiny stand-in for the page.

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { europeanaCountry, dplaCountry } = require("../countries");

let failures = 0;
function check(name, ok) {
  if (!ok) failures += 1;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}`);
}
function same(name, got, want) {
  check(`${name}: ${JSON.stringify(got)}`, JSON.stringify(got) === JSON.stringify(want));
}

// ---------- Reading the country ----------
same("Europeana: one country", europeanaCountry(["Spain"]), ["Spain"]);
same("Europeana: several", europeanaCountry(["France", "Germany", "France"]), ["France", "Germany"]);
same("Europeana: long US name", europeanaCountry(["United States of America"]), ["United States"]);
same("Europeana: none", europeanaCountry(undefined), []);
same("Europeana: empty", europeanaCountry([""]), []);
same("DPLA: state hub item", dplaCountry("The Portal to Texas History", "El Paso Public Library"), ["United States"]);
same("DPLA: hub, no holder", dplaCountry("PA Digital", null), ["United States"]);
same("DPLA: abroad", dplaCountry("HathiTrust", "Universidad Complutense de Madrid"), ["Spain"]);
same("DPLA: known American in HathiTrust", dplaCountry("HathiTrust", "University of Michigan"), ["United States"]);
same("DPLA: unknown HathiTrust holder", dplaCountry("HathiTrust", "Some Unlisted Library"), []);
same("DPLA: unknown Internet Archive holder", dplaCountry("Internet Archive", "Some Unlisted Library"), []);
same("DPLA: unknown BHL holder", dplaCountry("Biodiversity Heritage Library", null), []);
same("DPLA: Toronto college", dplaCountry("Internet Archive", "University of Toronto - Robarts Library"), ["Canada"]);
same("DPLA: Oxford, Georgia", dplaCountry("Digital Library of Georgia", "Oxford College Library (Oxford, Ga.)"), ["United States"]);

// ---------- The page's filter code ----------
const page = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
const start = page.indexOf("// ---------- Filters (the overview panel) ----------");
const end = page.indexOf("// The decade chart: one bar per decade");
check("filter code found in the page", start > 0 && end > start);

function element() {
  return {
    children: [], attributes: {}, listeners: {}, text: "",
    appendChild(child) { this.children.push(child); },
    append(...parts) { parts.forEach((p) => this.children.push(p)); },
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(name, fn) { this.listeners[name] = fn; },
    focus() { focused = this; },
    querySelectorAll() { // every button inside
      return this.children.filter((c) => typeof c !== "string")
        .flatMap((c) => [...(c.type === "button" ? [c] : []), ...c.querySelectorAll()]);
    },
    set textContent(value) { this.text = value; this.children = []; },
    get textContent() { return this.text + this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(" "); },
    set innerHTML(value) { this.children = []; },
  };
}
const byId = {};
let focused = null; // what the keyboard is on
const sandbox = {
  document: { createElement: element, getElementById: (id) => (byId[id] = byId[id] || element()) },
  resultsBox: element(), statusLine: element(), summaryText: "", noteText: "",
  closeDetails() {}, makeResultCard: (item) => Object.assign(element(), { text: item.title }),
  decadeGroup: element,
};
vm.createContext(sandbox);
const helpers = page.slice(page.indexOf("// ---------- Making page elements"), page.indexOf("// ---------- (end of making page elements)"));
vm.runInContext("let allResults = [];\n" + helpers + page.slice(start, end), sandbox);
const run = (code) => vm.runInContext(code, sandbox);

const item = (title, source, country, isFolder) => ({ title, source, country, isFolder, type: "Text", languages: [] });
const show = (list) => { sandbox.list = list; run("allResults = list; showResults();"); };
const shown = () => sandbox.resultsBox.children.map((c) => c.text);
// Every group in the panel: its heading and its chips' wording.
const groups = () => byId.facets.children.filter((b) => b.children.length).map((b) => ({
  title: b.children[0] && b.children[0].textContent,
  chips: b.children[1] ? b.children[1].children : [],
}));
const chips = (title) => ((groups().find((g) => g.title === title) || {}).chips || []).map((c) => c.textContent.trim());
const press = (title, start) => groups().find((g) => g.title === title).chips
  .find((c) => c.textContent.startsWith(start)).listeners.click();

const list = [
  item("a", "National Archives", ["United States"], true),
  item("b", "Library of Congress", ["United States"], false),
  item("c", "Europeana", ["Spain"], false),
  item("d", "Europeana", [], false),
  item("e", "Europeana", ["Spain", "France"], false),
];
show(list);
same("folders shown at first", shown(), ["a", "b", "c", "d", "e"]);
same("country chips, Not stated last", chips("Held in"), ["United States 2", "Spain 2", "France 1", "Not stated 1"]);
same("folder switch", chips("Folders"), ["Hide folders 1"]);

press("Folders", "Hide");
same("folders hidden", shown(), ["b", "c", "d", "e"]);
same("switch is pressed", groups().find((g) => g.title === "Folders").chips[0].attributes["aria-pressed"], "true");
same("other counts follow", chips("Held in"), ["Spain 2", "United States 1", "France 1", "Not stated 1"]);
check("counts as a filter", run("anyFilter()"));

press("Held in", "Spain");
press("Held in", "Not stated");
same("several countries chosen", shown(), ["c", "d", "e"]);
same("folder count follows countries", chips("Folders"), ["Hide folders 0"]);
same("archive counts follow", chips("Archive"), ["Europeana 3"]);

sandbox.list = [...list, item("f", "DPLA", ["Spain"], false)];
run("allResults = list; dropFiltersWithNoResults(); showResults();");
same("choices survive late results", shown(), ["c", "d", "e", "f"]);
check("folder switch survives", run('filters.folders.has("hide")'));

// ---------- Keyboard focus after a redraw ----------
focused = null;
run("showResults();"); // results loading or arriving late
check("loading results doesn't move focus", focused === null);
press("Held in", "Spain"); // switches Spain off
check("focus returns to the pressed chip", focused !== null && focused.filterKey === "country:Spain");
check("it is the redrawn button", groups().find((g) => g.title === "Held in").chips.includes(focused));
press("Folders", "Hide"); // switches folders back on
check("focus returns to Hide folders", focused.filterKey === "folders:hide");
press("Folders", "Hide");
byId["clear-box"].querySelectorAll().find((b) => b.textContent === "Clear all filters").listeners.click();
check("Clear all moves focus to the panel title", focused === byId["overview-title"]);

run("clearFilters(); showResults();");
same("clear all", shown(), ["a", "b", "c", "d", "e", "f"]);
check("nothing left on", !run("anyFilter()"));

show([item("g", "DPLA", ["United States"], false)]);
same("no folders: no switch", chips("Folders"), []);
same("one country still gets a chip", chips("Held in"), ["United States 1"]);

process.exit(failures ? 1 : 0);
