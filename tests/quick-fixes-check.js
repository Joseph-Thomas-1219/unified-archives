// tests/quick-fixes-check.js — checks of the small cleaning helpers in tidy.js.
//
// Usage:  node tests/quick-fixes-check.js
// Needs no internet and no running site. Prints pass/fail for each check and
// exits with an error code if any check fails.

const { titleCase, tidyTitle, tidyDate, languageFromCode, looksLikePoster, posterType, typeFromFormats, calisphereThumbnail } = require("../tidy");
const { yearRange } = require("../dates");

let failures = 0;
function check(name, ok) {
  if (!ok) failures += 1;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}`);
}
function same(name, got, want) {
  check(`${name}: ${JSON.stringify(got)}`, got === want);
}

// ---------- Dates ----------
same("time of day removed", tidyDate("1918-01-01T00:00:00Z"), "1918-01-01");
same("range with times", tidyDate("1918-01-01T00:00:00 - 1919-12-31T00:00:00"), "1918-01-01–1919-12-31");
same("empty end", tidyDate("1918/ /"), "1918");
same("open end", tidyDate("1918–.."), "1918–");
same("approximate", tidyDate("1916~"), "ca. 1916");
same("stray bracket", tidyDate("1918]]"), "1918");
same("set of years", tidyDate("[1910..1920]"), "1910–1920");
same("compact date", tidyDate("19181209"), "1918-12-09");
same("plain year untouched", tidyDate("1918"), "1918");
same("slashes untouched", tidyDate("1969/06/16"), "1969/06/16");
same("brackets kept when matched", tidyDate("[1918]"), "[1918]");
same("year range untouched", tidyDate("1914-18"), "1914-18");
same("not a date (8 digits, bad month)", tidyDate("19181309"), "19181309");
same("missing date", tidyDate(null), null);
check("tidied dates still give years", ["1918-01-01", "1918-01-01–1919-12-31", "1918–", "ca. 1916", "1918-12-09"].every((d) => yearRange(d)));
check("range keeps both years", yearRange("1918-01-01–1919-12-31").start === 1918 && yearRange("1918-01-01–1919-12-31").end === 1919);

// ---------- Capital letters ----------
same("accented letters", titleCase("ciudad juárez"), "Ciudad Juárez");
same("accent at the start", titleCase("états-unis"), "États-Unis");
same("small words", titleCase("prints and photographs division"), "Prints and Photographs Division");

// ---------- Titles ----------
same("line breaks and tabs", tidyTitle("Pancho Villa ritorna!\n\t\t  Film"), "Pancho Villa ritorna! Film");

// ---------- Languages ----------
same("Bulgarian", languageFromCode("bg"), "Bulgarian");
same("three-letter code", languageFromCode("fra"), "French");
same("not a code", languageFromCode("spanish"), null);

// ---------- Posters and formats ----------
check("poster in subjects", looksLikePoster(["War bonds", "Posters"]));
check("broadside", looksLikePoster(["Broadsides"]));
check("not a poster", !looksLikePoster(["Postage stamps", "Letters"]));
same("poster: text becomes Poster", posterType("Text", ["Posters"]), "Poster");
same("poster: no type becomes Poster", posterType(null, ["Broadsides"]), "Poster");
same("poster: a film about posters stays", posterType("Film/Video", ["Posters"]), null);
same("poster: a recording about posters stays", posterType("Audio", ["Posters"]), null);
same("format: photograph", typeFromFormats(["Glass plate negative"]), "Image");
same("format: map", typeFromFormats(["Map"]), "Map");
same("format: nothing clear", typeFromFormats(["1 box"]), null);

// ---------- Calisphere thumbnails ----------
const record = { stringValue: '{ "harvest_id_s" : "79--78392ba7-c18e-405b-89e7-02d56f6c5d59" }' };
same("Calisphere thumbnail moved", calisphereThumbnail("https://thumbnails.calisphere.org/clip/150x150/d0a5d37844fe1838f132db631cf065fa", record),
  "https://calisphere.org/crop/150x150/79/d0a5d37844fe1838f132db631cf065fa");
same("Calisphere without the collection number: none", calisphereThumbnail("https://thumbnails.calisphere.org/clip/150x150/d0a5d37844fe1838f132db631cf065fa", null), null);
same("other thumbnails untouched", calisphereThumbnail("https://example.org/a.jpg", null), "https://example.org/a.jpg");

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
