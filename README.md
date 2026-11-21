# Unified Archives

A free, noncommercial website where historians type one search and get primary sources from several digital archives in a single list.

The site does not host or copy any documents. It sends each search to the archives' public APIs, combines the results, and links every result back to the original record, crediting the archive and the holding institution.

## Sources

- **Digital Public Library of America (DPLA)**: working
- **Library of Congress**: working
- **Europeana**: working

## Status

Early development. Working now:

- One search across DPLA, the Library of Congress and Europeana, merged into a single list
- A mix of material types (text, audio, film, images), with near-duplicates grouped
- Date filtering (From/To years). Since most DPLA records only have free-text dates, the site reads the years from each record itself rather than relying on DPLA's date filter.
- Ranking for research: primary sources about the topic and from its period first, a mix of formats near the top, and a fair share for each archive (see `relevance.js`; compare with `node tests/relevance-check.js after`).
- An overview panel above the results: counts by type of material, a chart of results by decade, archive and language. Clicking any of them narrows the list instantly.
- Result details: rest the pointer on a result (or click "Details ▾"; tap on phones) to see its creator, place, language, description with your search words highlighted, subject headings (click one to search for it) and collection.

- Cite and save: each result has a Chicago-style citation to copy, and a Save button. Saved sources (kept in your browser only) can be copied as a bibliography, downloaded for Zotero (.ris: in Zotero, File → Import) or as a spreadsheet (.csv).

Next: deploy it as a public site, then request Europeana's project key.

## Running it on your own computer

1. Install [Node.js](https://nodejs.org) (LTS version).
2. Create a file named `.env` with your keys, one per line: `DPLA_API_KEY=your-key-here` and `EUROPEANA_API_KEY=your-key-here` (Europeana is optional; without it the site searches the other two).
3. In this folder, run `npm start`, then open http://localhost:3000
