# Unified Archives

A free, noncommercial website where historians type one search and get primary sources from several digital archives in a single list.

The site does not host or copy any documents. It sends each search to the archives' public APIs, combines the results, and links every result back to the original record, crediting the archive and the holding institution.

## Sources

- **Digital Public Library of America (DPLA)**: working
- **Library of Congress**: working
- **Europeana**: planned

## Status

Early development. Working now:

- One search across DPLA and the Library of Congress, merged into a single list
- A mix of material types (text, audio, film, images), with near-duplicates grouped
- Date filtering (From/To years). Since most DPLA records only have free-text dates, the site reads the years from each record itself rather than relying on DPLA's date filter.

Next: a filter for type of material, then Europeana.

## Running it on your own computer

1. Install [Node.js](https://nodejs.org) (LTS version).
2. Create a file named `.env` with your DPLA key: `DPLA_API_KEY=your-key-here`
3. In this folder, run `npm start`, then open http://localhost:3000
