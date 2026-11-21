# Unified Archives

A free, noncommercial website where historians type one search and get primary sources from several digital archives in a single list.

The site does not host or copy any documents. It sends each search to the archives' public APIs, combines the results, and links every result back to the original record, crediting the archive and the holding institution.

## Sources

- **Digital Public Library of America (DPLA)**: working
- **Library of Congress**: next
- **Europeana**: planned

## Status

Early development. Keyword search works for DPLA. Next come Library of Congress search, a combined results list, and filters for date and type of material.

## Running it on your own computer

1. Install [Node.js](https://nodejs.org) (LTS version).
2. Create a file named `.env` with your DPLA key: `DPLA_API_KEY=your-key-here`
3. In this folder, run `npm start`, then open http://localhost:3000
