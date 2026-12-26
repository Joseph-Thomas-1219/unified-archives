# Unified Archives

A free, noncommercial website where historians type one search and get primary sources from several digital archives in a single list.

**Live site: https://unified-archives.onrender.com**

The site does not host or copy any documents. It sends each search to the archives' public APIs, combines the results, and links every result back to the original record, crediting the archive and the holding institution.

## Sources

- **Digital Public Library of America (DPLA)**: working
- **Library of Congress**: working
- **Europeana**: working
- **National Archives (NARA Catalog)**: working

## Status

Early development. Working now:

- One search across DPLA, the Library of Congress, Europeana and the National Archives, merged into a single list. Records DPLA also collects from the National Archives are shown once, from the National Archives itself.
- A mix of material types (text, audio, film, images), with near-duplicates grouped
- Large groups folded: the best 3 cards from a collection (or, without a usable collection, the best 5 from one DPLA or Europeana institution) show where they rank, and a button opens the rest. Page only (the ranking and counts don't change); the rules are in `public/index.html`, and `node tests/collections-check.js` checks them.
- Date filtering (From/To years). Since most DPLA records only have free-text dates, the site reads the years from each record itself rather than relying on DPLA's date filter.
- Ranking for research: primary sources about the topic and from its period first, a mix of formats near the top, and a fair share for each archive (see `relevance.js`). With the site running, `node tests/relevance-check.js some-label` saves the top results for six test searches to `tests/results/some-label.txt` (kept on your computer only) to compare before and after a change; `node tests/relevance-logic-check.js` and `node tests/dates-check.js` check the ranking rules and date reading without the internet.
- An overview panel above the results: counts by type of material, a chart of results by decade, archive, the country where the item is held ("Held in") and language, plus "Hide folders" when the list has archival folders. Clicking any of them narrows the list instantly.
- Result details: rest the pointer on a result (or click "Details ▾"; tap on phones) to see its creator, place, language, description with your search words highlighted, subject headings (click one to search for it) and collection.
- Slow archives: the first results appear as soon as DPLA, Europeana and the National Archives have answered (after 5 seconds at most, if one of them is slow too). The Library of Congress often takes 10 to 60 seconds, so its results follow: when they are ready, a button on the page adds them and ranks the whole list again. If the Library fails, the server tries once more in the background, and the button appears if that works. The Library's books and newspapers are slower than its photos, manuscripts and maps, so they are searched only when a visitor presses "Search Library of Congress books and newspapers" (up to a minute); the page then adds them to the list. If only the books or only the newspapers come through, those are added, the server asks once more for the missing part alone, and a button adds it or tries again. Each newspaper page comes with the lines around your search words (`passages.js`), read from old scans by a computer, so expect misspellings. To stay under the Library's limit (20 requests a minute; going over blocks the site for an hour), the server makes at most 15 Library requests a minute and says the Library is busy past that.
- Cite and save: each result has a Chicago-style citation to copy, and a Save button. Saved sources (kept in your browser only) can be copied as a bibliography, downloaded for Zotero (.ris: in Zotero, File → Import) or as a spreadsheet (.csv).

Deployed on Render (see "Deploying" below). Next: a ranking check across many searches, then request Europeana's project key and a higher National Archives limit.

## Search suggestions

For some searches the page offers "Also try:" links with other words the archives may use (period terms, or Spanish, French and German ones). The list is in `suggestions.js`. To add a group, copy an existing one inside `GROUPS`, for example `["victory gardens", { term: "war gardens", note: "First World War" }],`, change the words (the top of the file explains the parts), then run `node tests/suggestions-check.js` and restart the server. Only add terms you are sure records really use.

## Running it on your own computer

1. Install [Node.js](https://nodejs.org) (LTS version).
2. Copy `.env.example` to a new file named `.env` and paste your keys after the `=` signs: `DPLA_API_KEY`, `EUROPEANA_API_KEY` and `NARA_API_KEY`. Europeana and the National Archives are optional; without a key, the site leaves that archive out. `.env` is never uploaded to GitHub.
3. In this folder, run `npm start`, then open http://localhost:3000

## Checks

The files ending in `-check.js` in `tests/` try the site's code with made-up archives, so they need no internet and no keys (except `relevance-check.js`, which really searches). Run one with, for example, `node tests/safety-check.js`; each line says pass or FAIL. `safety-check.js` covers the promises to the archives and visitors (limits, what is never saved, what is never shown), `reliability-check.js` covers slow and failing archives, and `exports-check.js` covers citations and the Zotero and spreadsheet files.

## Ranking check

Judge the top 10 results of many searches by eye, to see whether a ranking change makes them better. It runs only on your computer.

1. Before the change, start the site: `npm start`
2. In a second Terminal window: `node tests/judge.js before`, then open http://127.0.0.1:3200
3. Mark each result Good, Okay or Off-topic (Tab to move, 1 / 2 / 3 to judge). Progress is saved as you go; Control + C stops it.
4. Make the change, restart the site (Control + C, `npm start`), and run `node tests/judge.js after`.
5. Compare at http://127.0.0.1:3200/scores

The 12 shared searches are in `tests/ranking-searches.json`. To add your own, make `tests/results/my-searches.txt` (never uploaded), one search per line, with an optional range: `gold rush letters | 1848-1860`. New searches are spaced at least 25 seconds apart to respect the Library of Congress's limit. Verdicts are saved in `tests/results/judgments.json`; for National Archives results only counts are kept (its terms), so those are judged again in each run. `node tests/judge-check.js` checks the tool without the internet.

## Deploying

The site is one small Node server (`server.js`) with no add-ons to install. On a hosting service, set these as environment variables (the host's settings page, not a file you upload):

- `DPLA_API_KEY`, `EUROPEANA_API_KEY` and `NARA_API_KEY`: your keys, as in `.env`. Never commit `.env`.
- `PORT`: the port the host tells the server to use. Most hosts set it for you.
- `HOST=0.0.0.0`: lets visitors reach the server. Without it, the server only answers on the computer it runs on.
- `TRUST_PROXY=1`: set this when the host puts its own "proxy" machine in front of the server (almost all do). The search limit then reads each visitor's real address instead of counting everyone as one visitor. It uses the address Cloudflare notes (`CF-Connecting-IP`), which suits Render; the first search after a restart writes which note was used in the host's log. On a host without Cloudflare, visitors could fake that note, so check `visitorAddress` in `server.js` first.
- `NARA_USAGE_FILE`: where to keep the National Archives request count, on a disk the host doesn't erase (on Render: add a disk mounted at `/var/data`, then set `NARA_USAGE_FILE=/var/data/nara-usage.json`).

Start command: `npm start` (it reads `.env` when there is one, and otherwise the host's settings). The Node version (24) is set in `.node-version`.

Choose a host that keeps one Node server running all the time (for example a Render or Railway web service, or a small virtual server), not "serverless functions" (Vercel or Netlify functions). The saved searches (the cache), the Library of Congress waiting line and its background retry, the progress line and the search limit all live in that one running server's memory. Serverless functions start fresh for each request, so none of that would work.

The search limit is 120 new searches per 10 minutes per internet address, so a class on one campus network can search together. Repeats answered from the saved copy, progress checks and the "add them" button don't count; the books-and-newspapers button counts when it really asks the Library. The numbers are explained in `server.js` ("A fair share for every visitor").

### The National Archives' rules

The National Archives' API terms differ from the other archives in three ways, and the site follows them:

- **No saving its results.** Its answers are never kept in the cache; every search asks it fresh.
- **A monthly limit.** The key allows 10,000 requests a month, and going over blocks it until the 1st. The site stops at 9,500 a month and 1,000 a day (change them with `NARA_MONTHLY_LIMIT` and `NARA_DAILY_LIMIT`), and keeps its count in `nara-usage.json` so a restart doesn't forget it. Some hosts erase files when the site is redeployed, which resets the count, so don't redeploy many times in a busy month. For a higher limit (150,000 a month), email Catalog_API@nara.gov once the site is public.
- **A notice.** The footer and About page say: "This product uses the National Archives Catalog API but is not endorsed or certified by the National Archives and Records Administration." Its logo may not be used.
