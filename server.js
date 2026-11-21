// server.js — the "middleman" between your web page and DPLA.
//
// What it does:
//   1. Shows the search page (public/index.html) when you visit http://localhost:3000
//   2. When the page asks for /api/search?q=something, it adds your secret
//      DPLA key, asks DPLA, tidies up the answer, and sends it back to the page.
// The key stays here on the server; the web page never sees it.

const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = 3000;
const DPLA_KEY = process.env.DPLA_API_KEY; // read from the .env file
const RESULTS_PER_PAGE = 20;

// ---------- Small helpers for DPLA's messy data ----------

// DPLA sometimes gives one value and sometimes a list. This always returns one.
function first(value) {
  return Array.isArray(value) ? value[0] : value;
}

// Institution names can be plain text or { name: "..." }.
function nameOf(value) {
  const v = first(value);
  if (!v) return null;
  return typeof v === "string" ? v : v.name || null;
}

// Only allow normal web links (protects the page from odd or harmful links).
function safeLink(url) {
  const u = first(url);
  return typeof u === "string" && /^https?:\/\//i.test(u) ? u : null;
}

// Turn one DPLA record into the simple shape our page uses.
function cleanDplaItem(doc) {
  const src = doc.sourceResource || {};
  const date = first(src.date);
  const rights = first(doc.rights) || first(src.rights) || null;

  return {
    title: first(src.title) || "Untitled",
    date: date ? date.displayDate || date.begin || null : null,
    institution: nameOf(doc.dataProvider) || nameOf(doc.provider),
    thumbnail: safeLink(doc.object),
    rights: rights,
    rightsIsLink: Boolean(safeLink(rights)),
    link: safeLink(doc.isShownAt),
    source: "DPLA",
  };
}

// ---------- Asking DPLA ----------

async function searchDpla(query) {
  const url = new URL("https://api.dp.la/v2/items");
  url.searchParams.set("q", query);
  url.searchParams.set("page_size", RESULTS_PER_PAGE);
  url.searchParams.set("api_key", DPLA_KEY);

  const response = await fetch(url);
  if (response.status === 401 || response.status === 403) {
    throw new Error("DPLA rejected the API key. Check the key in your .env file.");
  }
  if (!response.ok) {
    throw new Error(`DPLA had a problem (status ${response.status}). Try again in a minute.`);
  }

  const data = await response.json();
  return {
    total: data.count || 0,
    results: (data.docs || []).map(cleanDplaItem),
  };
}

// ---------- The web server itself ----------

function sendJson(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  // The page asking for search results
  if (url.pathname === "/api/search") {
    const query = (url.searchParams.get("q") || "").trim();
    if (!query) return sendJson(res, 400, { error: "Type something to search for." });

    try {
      const dpla = await searchDpla(query);
      return sendJson(res, 200, dpla);
    } catch (err) {
      console.error("Search failed:", err.message);
      return sendJson(res, 502, { error: err.message });
    }
  }

  // Anything else: show the search page
  if (url.pathname === "/" || url.pathname === "/index.html") {
    const page = fs.readFileSync(path.join(__dirname, "public", "index.html"));
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(page);
  }

  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("Not found");
});

// Stop early with a clear message if the key hasn't been added yet.
if (!DPLA_KEY || DPLA_KEY === "paste-your-key-here") {
  console.error("\nNo DPLA key found. Open the .env file and paste your key after DPLA_API_KEY=\n");
  process.exit(1);
}

// "127.0.0.1" means only your own computer can open the site for now.
server.listen(PORT, "127.0.0.1", () => {
  console.log(`\nSearch site running. Open http://localhost:${PORT} in your browser.`);
  console.log("Press Control + C here to stop it.\n");
});
