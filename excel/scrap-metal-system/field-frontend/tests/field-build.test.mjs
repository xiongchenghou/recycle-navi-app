import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const output = fileURLToPath(new URL("../dist/field/", import.meta.url));
const origin = "https://example.test";

// This checks the emitted subpath bundle, not a deployed route or a live API.
test("the field entry and its local assets stay inside /field/", async () => {
  const html = await readFile(path.join(output, "index.html"), "utf8");
  assert.match(html, /<script\b[^>]*\btype="module"/);
  const assets = [...html.matchAll(/\b(?:src|href)="([^"]+)"/g)]
    .map((match) => new URL(match[1], `${origin}/field/`))
    .filter((url) => url.origin === origin);

  assert.ok(assets.some((url) => url.pathname.endsWith(".js")), "built JS entry required");
  assert.ok(assets.some((url) => url.pathname.endsWith(".css")), "built stylesheet required");
  for (const url of assets) {
    assert.ok(url.pathname.startsWith("/field/"), `asset escapes field mount: ${url.pathname}`);
    const file = path.resolve(output, decodeURIComponent(url.pathname.slice("/field/".length)));
    const relative = path.relative(output, file);
    assert.ok(!relative.startsWith("..") && !path.isAbsolute(relative), "asset must stay in bundle");
    assert.ok((await stat(file)).isFile(), `missing built asset: ${url.pathname}`);
  }
});

// The deployed project serves dist/ so the bundle lives at /field/…; the rewrites send screens to the entry
// and never swallow /field/assets or names with a dot (those are served if real, 404 otherwise).
test("vercel.json builds the /field/ bundle and routes only screens to the entry", async () => {
  const config = JSON.parse(await readFile(fileURLToPath(new URL("../vercel.json", import.meta.url)), "utf8"));
  assert.equal(config.buildCommand, "npm run build:field");
  assert.equal(config.outputDirectory, "dist");
  const toEntry = config.rewrites.map((r) => ({ re: new RegExp(`^${r.source}$`), to: r.destination }));
  const hit = (p) => toEntry.some(({ re }) => re.test(p));
  for (const p of ["/field", "/field/", "/field/work", "/field/work/abc"]) assert.ok(hit(p), `${p} goes to the entry`);
  for (const p of ["/field/assets/index-x.js", "/field/assets", "/field/foo.bar", "/", "/login", "/fieldx"]) assert.ok(!hit(p), `${p} is not rewritten`);
  assert.ok(config.rewrites.every((r) => r.destination === "/field/index.html"));
});
test("the entry page is named for staff and is Japanese", async () => {
  const html = await readFile(path.join(output, "index.html"), "utf8");
  assert.match(html, /<html lang="ja">/);
  assert.match(html, /<title>外場作業<\/title>/);
  assert.doesNotMatch(html, /Prototype/);
});
