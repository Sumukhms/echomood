// Every translation file covers the same text, and landing pages are complete
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { landingFiles } from "../landing/pages.js";

const languages = ["hi", "kn", "ta", "te"];
const words = Object.fromEntries(await Promise.all(languages.map(async (code) => [code, (await import(`../src/locales/${code}.js`)).default])));

test("all menu languages have the same keys and no empty text", () => {
  for (const code of languages) {
    assert.deepEqual(Object.keys(words[code]), Object.keys(words.hi), code);
    assert.ok(Object.values(words[code]).every((text) => text.trim()), code);
  }
});

test("text passed straight to t() has a translation", () => {
  const files = ["../src/", "../src/components/"].flatMap((dir) => readdirSync(new URL(dir, import.meta.url)).filter((f) => f.endsWith(".jsx")).map((f) => dir + f));
  const used = files.flatMap((file) => [...readFileSync(new URL(file, import.meta.url), "utf8").matchAll(/\bt\("([^"]+)"\)/g)].map((m) => m[1]));
  assert.ok(used.length > 30);
  assert.deepEqual([...new Set(used)].filter((text) => !words.hi[text]), []);
});

test("landing pages link to each other and are in the sitemap", () => {
  const { "sitemap.xml": sitemap, ...pages } = landingFiles();
  assert.equal(Object.keys(pages).length, languages.length + 1);
  for (const [file, html] of Object.entries(pages)) {
    assert.ok(sitemap.includes("/" + file) && !html.includes("undefined"), file);
    for (const other of Object.keys(pages)) assert.ok(html.includes("/" + other), file + " links to " + other);
  }
});
