/*
 * Copyright 2026 Darkcollective, LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/*
 * The manifest of links between the Relix site and Forge (RELIX.md section 10.4), `gen/relix-links.json`. The test makes the
 * manifest again, in memory, from the corpus and the pack as they are now (every example imported, encoded, decoded and baked
 * in Node: about ten seconds), and fails if the committed file differs from it by what a link opens (the recipe and the
 * tabs, not the bytes of the fragment, which depend on zlib) or by anything else it says. Because every link of the new
 * manifest was baked to the JVM's rows while it was made, a committed link that opens the same recipe bakes to them too.
 * To refresh the file after a change to the corpus, the importer, the engine or the catalogue (after `npm run build`):
 *
 *   npm run gen:relix:links
 */
import { readFileSync, writeFileSync } from "node:fs";
import { decodeShare } from "@forge/recipe";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  FORGE_SITE,
  LINKS_FILE,
  linkBakesToJvm,
  makeContext,
  makeLinks,
  manifestText,
  readCorpus,
  normaliseScript,
  scriptHash,
} from "./links-lib.js";
import type { LinksContext, LinksManifest } from "./links-lib.js";

const WRITE = process.env["FORGE_LINKS_WRITE"] === "1";

let ctx: LinksContext;
let fresh: LinksManifest;
let committed: LinksManifest;
let seconds = 0;

beforeAll(async () => {
  ctx = await makeContext();
  const t = Date.now();
  fresh = await makeLinks(ctx);
  seconds = (Date.now() - t) / 1000;
  if (WRITE) writeFileSync(LINKS_FILE, await manifestText(fresh));
  committed = JSON.parse(readFileSync(LINKS_FILE, "utf8")) as LinksManifest;
}, 300_000);

afterAll(async () => {
  await ctx.dispose();
});

const fragmentOf = (url: string): string => url.slice(`${FORGE_SITE}/#`.length);

/** What a link opens: the recipe and the tabs, as text. */
async function opens(url: string): Promise<string> {
  const r = await decodeShare(fragmentOf(url), { catalogue: ctx.catalogue, pins: "strict" });
  if (!r.ok) return `does not decode: ${r.error.message}`;
  return JSON.stringify([
    r.recipe,
    (r.tabs ?? []).map((t) => [t.name, [...t.bytes]]),
    r.input ?? null,
  ]);
}

describe("the links of the Relix site (RELIX.md section 10.4)", () => {
  test("the committed file is in the written form: sorted keys, two spaces, a newline at the end", async () => {
    const text = readFileSync(LINKS_FILE, "utf8");
    expect(text).toBe(await manifestText(JSON.parse(text) as LinksManifest));
  });

  test("the committed file says what the corpus and the pack say now, and its links open the same recipes", async () => {
    // Everything but the bytes of the links.
    const strip = (m: LinksManifest): unknown => ({
      ...m,
      examples: m.examples.map((e) => ({ id: e.id, script: e.script, sha256: e.sha256 })),
    });
    expect(
      strip(committed),
      "the manifest is stale: `npm run gen:relix:links` refreshes it",
    ).toEqual(strip(fresh));
    const stale: string[] = [];
    for (const [i, e] of committed.examples.entries()) {
      const now = fresh.examples[i];
      if (now === undefined || (await opens(e.url)) !== (await opens(now.url))) stale.push(e.id);
    }
    expect(stale, "links that open another recipe now: `npm run gen:relix:links`").toEqual([]);
  });

  test("every linked example bakes, from the committed link, to the rows of the JVM", async () => {
    const jvm = new Map(readCorpus().map((e) => [e.id, e.jvm]));
    const failed: string[] = [];
    for (const e of committed.examples) {
      if (!(await linkBakesToJvm(ctx, fragmentOf(e.url), jvm.get(e.id) ?? ""))) failed.push(e.id);
    }
    expect(failed).toEqual([]);
  });

  test("every example of the corpus is listed once, in the order of the corpus, with the hash of its script", () => {
    const corpus = readCorpus();
    const listed = new Map<string, string>(
      [...committed.examples, ...committed.unlinked].map((e) => [e.id, e.sha256]),
    );
    expect(committed.examples.length + committed.unlinked.length).toBe(corpus.length);
    expect(listed.size).toBe(corpus.length);
    for (const ex of corpus) expect(listed.get(ex.id), ex.id).toBe(scriptHash(ex.script));
    // the script of an entry is the normalised script, and its hash is exactly the hash of it
    const scripts = new Map(corpus.map((e) => [e.id, normaliseScript(e.script)]));
    for (const e of [...committed.examples, ...committed.unlinked]) {
      expect(e.script, e.id).toBe(scripts.get(e.id));
      expect(scriptHash(e.script), e.id).toBe(e.sha256);
      expect(e.script, e.id).toBe(e.script.replace(/\s+$/, ""));
      expect(e.script, e.id).not.toContain("\r\n");
    }
    // no probe of the engine is listed
    for (const e of [...committed.examples, ...committed.unlinked])
      expect(e.id, e.id).toMatch(/\.md#\d+$/);
    const order = new Map(corpus.map((e, i) => [e.id, i]));
    for (const list of [committed.examples, committed.unlinked]) {
      const at = list.map((e) => order.get(e.id) ?? -1);
      expect(at).toEqual([...at].sort((a, b) => a - b));
    }
    // each reason is one of the six, and a good share of the corpus is linked
    const reasons = [
      "refused-statement",
      "unbound-name",
      "blocked",
      "too-large",
      "result-differs",
      "invalid",
    ];
    for (const u of committed.unlinked) expect(reasons, u.id).toContain(u.reason);
    expect(committed.examples.length).toBeGreaterThan(100);
  });

  test("the hash is of the script with CRLF as LF and no whitespace at the end", () => {
    const h = scriptHash("query { T };");
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(scriptHash("query { T };\r\n\r\n")).toBe(h);
    expect(scriptHash("a\r\nb \t\n")).toBe(scriptHash("a\nb"));
    expect(scriptHash(" a")).not.toBe(scriptHash("a"));
    // SHA-256 of "abc", the known answer
    expect(scriptHash("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  test("every word has its URL, every page lists its words, and the two maps agree", () => {
    expect(Object.keys(committed.words).length).toBeGreaterThan(50);
    for (const [word, w] of Object.entries(committed.words)) {
      expect(word).toMatch(/^relix:/);
      expect(w.url, word).toMatch(new RegExp(`^${FORGE_SITE}/ops/relix/[a-z0-9_-]+/$`));
      for (const p of w.pages) expect(committed.pages[p]?.words, p).toContain(word);
    }
    for (const [page, p] of Object.entries(committed.pages)) {
      for (const word of p.words) expect(committed.words[word]?.pages, word).toContain(page);
    }
  });

  test("the time to make the manifest is reported", () => {
    console.log(
      `relix links: ${committed.examples.length} linked, ${committed.unlinked.length} unlinked, made in ${seconds.toFixed(1)} s`,
    );
    expect(seconds).toBeLessThan(240);
  });
});
