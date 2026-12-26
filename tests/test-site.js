// tests/test-site.js — starts the real server.js with made-up archives
// (archives-stub.js) for safety-check.js and reliability-check.js.
// It needs no internet and no keys, and keeps its own count of National
// Archives requests, so your real nara-usage.json is never touched.

const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const KEYS = { DPLA_API_KEY: "secret-dpla", EUROPEANA_API_KEY: "secret-europeana", NARA_API_KEY: "secret-nara" };

// extra: more settings for the server, such as { NARA_MONTHLY_LIMIT: "3" }
async function startSite(port, extra = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "unified-archives-check-"));
  const usageFile = path.join(folder, "usage.json");
  const server = spawn(process.execPath, ["--require", path.join(__dirname, "archives-stub.js"), path.join(__dirname, "..", "server.js")], {
    env: { PATH: process.env.PATH, PORT: String(port), NARA_USAGE_FILE: usageFile, ...KEYS, ...extra },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  const asked = []; // every request to an archive: "www.loc.gov /photos/"
  let log = ""; // everything the server printed
  let started = false;
  server.stdout.on("data", (chunk) => {
    for (const line of String(chunk).split("\n")) {
      if (line.startsWith("ASKED ")) asked.push(line.slice(6));
      else log += line + "\n";
      if (line.includes("Search site running")) started = true;
    }
  });
  server.stderr.on("data", (chunk) => { log += chunk; });
  for (let i = 0; i < 50 && !started; i++) await pause(100);
  if (!started) throw new Error(`the server didn't start (is port ${port} in use?)`);

  const base = `http://127.0.0.1:${port}`;
  const site = {
    // Ask the site for an address. Returns { status, text, headers, data }.
    async get(address, options) {
      const response = await fetch(base + address, options);
      const text = await response.text();
      let data = null;
      try { data = JSON.parse(text); } catch { /* a page, not JSON */ }
      return { status: response.status, text, headers: response.headers, data };
    },
    // An answer that may come in parts: each line of it, and when it arrived (ms).
    async getLines(address) {
      const began = Date.now();
      const response = await fetch(base + address);
      const lines = [];
      let text = "";
      const decoder = new TextDecoder();
      for await (const chunk of response.body) {
        text += decoder.decode(chunk, { stream: true });
        const parts = text.split("\n");
        text = parts.pop();
        for (const part of parts) lines.push({ ms: Date.now() - began, data: JSON.parse(part) });
      }
      if (text) lines.push({ ms: Date.now() - began, data: JSON.parse(text) });
      return { type: response.headers.get("content-type"), compressed: response.headers.get("content-encoding"), lines };
    },
    search: async (words, more = "") => (await site.get(`/api/search?q=${encodeURIComponent(words)}${more}`)).data,
    // Runs an action and returns { result, asked }, with the archive requests it caused.
    async counting(action) {
      const before = asked.length;
      const result = await action();
      await pause(150); // let the server's output arrive
      return { result, asked: asked.slice(before) };
    },
    async moveClock(ms) { server.send(ms); await pause(50); },
    usage: () => JSON.parse(fs.readFileSync(usageFile, "utf8")),
    log: () => log,
    stop() {
      server.kill();
      fs.rmSync(folder, { recursive: true, force: true });
    },
  };
  return site;
}

// The Library's parts that were asked, in order: "books,newspapers"
const libraryParts = (asked) => library(asked).map((line) => line.split("/")[1]).sort().join();
const library = (asked) => asked.filter((line) => line.startsWith("www.loc.gov"));
const nationalArchives = (asked) => asked.filter((line) => line.startsWith("catalog.archives.gov"));

module.exports = { startSite, pause, library, libraryParts, nationalArchives, KEYS };
