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
// The pages /packs/ and /packs/<id>/ and the file /packs/used-in.json (UI.md section 8.4), from synthetic packs and from the
// fixture pack of testdata/. Nothing is read from dist/, so these run before the build.
import type { Catalogue, CatalogueOp, HelpDoc } from "@forge/ops";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { BODY_MARKER, HEAD_MARKER, buildUsedIn, searchGuide } from "./build.js";
import { guidePath, packExamples, packGuides } from "./content-fs.js";
import type { ContentRoots } from "./content-fs.js";
import { examplePath } from "./examples-page.js";
import {
  buildPackPages,
  packFacts,
  packSitemapPaths,
  renderPackPage,
  renderPacksIndex,
} from "./packs-page.js";
import type { PackContent } from "./packs-page.js";

const FIXTURE: ContentRoots = {
  packsDir: fileURLToPath(new URL("./testdata/packs", import.meta.url)),
  generatedDir: fileURLToPath(new URL("./testdata/generated", import.meta.url)),
};

const op = (vocab: string, name: string): CatalogueOp =>
  ({
    qname: `${vocab}:${name}`,
    name,
    vocab,
    category: "Test",
    doc: `The ${name} op.`,
    aliases: [],
  }) as unknown as CatalogueOp;
const catalogue = (ops: CatalogueOp[]): Catalogue =>
  ({ format: 1, version: "c1", vocabs: [], ops }) as unknown as Catalogue;
const help = (): HelpDoc => ({ catalogue: "c1", ops: [] }) as unknown as HelpDoc;

const manifest = (extra: Record<string, unknown> = {}) => ({
  id: "alpha",
  name: "Alpha <b>",
  summary: "Does alpha things.",
  description: "A longer text about alpha.",
  version: "1.2.3",
  channel: "stable",
  requires: { packApi: 1, packs: ["beta", "hidden"] },
  capabilities: { effects: ["+random"] },
  ...extra,
});

const fixtureGuides = packGuides(FIXTURE);
const fixtureExamples = packExamples(FIXTURE);

function content(
  id: string,
  extra: Record<string, unknown> = {},
  withContent = false,
): PackContent {
  return {
    facts: packFacts(manifest({ id, name: id === "alpha" ? "Alpha <b>" : "Beta", ...extra })),
    catalogue: catalogue([op("zeta", "b"), op("zeta", "a"), op("aleph", "x")]),
    help: help(),
    guides: withContent ? fixtureGuides : [],
    examples: withContent ? fixtureExamples : [],
  };
}

const packs = [
  content("beta", { capabilities: { effects: [] }, requires: { packApi: 1 } }),
  content("alpha", { homepage: "https://example.org/a?x=1" }, true),
];
const template = `<!doctype html><html><head>${HEAD_MARKER}</head><body>${BODY_MARKER}</body></html>`;

describe("packFacts", () => {
  test("defaults csp to {}, requires to none and drops a homepage that is not https", () => {
    const f = packFacts({ id: "x", name: "X", homepage: "http://example.org/" });
    expect(f.capabilities).toEqual({ effects: [], csp: {} });
    expect(f.requires).toEqual([]);
    expect(f.homepage).toBeNull();
    expect(packFacts(null).id).toBe("");
  });
});

describe("the index", () => {
  const page = renderPacksIndex(packs);
  const html = page.body.toString();
  test("has the h1 Packs, one card per pack in id order and the number of operations", () => {
    expect(html.match(/<h1>/g)?.length).toBe(1);
    expect(html).toContain("<h1>Packs</h1>");
    expect(html.indexOf('href="/packs/alpha/"')).toBeLessThan(html.indexOf('href="/packs/beta/"'));
    expect(html).toContain("3 operations");
    expect(page.canonical).toBe("https://forge.darkcollective.com/packs/");
  });
  test("lists the titles of the guides of a pack, linked", () => {
    for (const g of fixtureGuides) {
      expect(html).toContain(`<a href="${guidePath(g.pack, g.slug)}">`);
    }
  });
  test("escapes names, marks the Guides entry of the nav as the current page", () => {
    expect(html).toContain("Alpha &lt;b&gt;");
    expect(html).not.toContain("Alpha <b>");
    expect(html).toContain('<a href="/packs/" aria-current="page">Guides</a>');
  });
});

describe("a pack page", () => {
  const alpha = packs[1] as PackContent;
  const html = renderPackPage(alpha, packs).body.toString();
  test("has one h1, the about section, the version and the homepage as an external link", () => {
    expect(html.match(/<h1>/g)?.length).toBe(1);
    expect(html).toContain("<h1>Alpha &lt;b&gt;</h1>");
    expect(html).toContain("A longer text about alpha.");
    expect(html).toContain("Version 1.2.3");
    expect(html).toContain(
      '<a href="https://example.org/a?x=1" rel="noopener noreferrer">example.org</a>',
    );
    expect(html).toContain("external site: example.org");
  });
  test("links the packs it needs that have a page and names the others", () => {
    expect(html).toContain('<li><a href="/packs/beta/">Beta</a></li>');
    expect(html).toContain("<li>hidden</li>");
  });
  test("says what it can do from the fixed table, and says so when it can do nothing extra", () => {
    expect(html).toContain("draws random numbers");
    const none = renderPackPage(packs[0] as PackContent, packs).body.toString();
    expect(none).toContain("No extra capabilities.");
    expect(none).toContain("Nothing else.");
    expect(none).toContain("This pack has no guides yet.");
    expect(none).toContain("This pack has no examples yet.");
  });
  test("groups the operations by vocabulary, in order, each linked to its page", () => {
    expect(html.indexOf("vocab-aleph")).toBeLessThan(html.indexOf("vocab-zeta"));
    expect(html.indexOf('href="/ops/zeta/a/"')).toBeLessThan(html.indexOf('href="/ops/zeta/b/"'));
    expect(html).toContain("The a op.");
  });
  test("check 5: links to every guide and every example of the pack", () => {
    expect(fixtureGuides.length).toBeGreaterThan(0);
    expect(fixtureExamples.length).toBeGreaterThan(0);
    for (const g of fixtureGuides) expect(html).toContain(`href="${guidePath(g.pack, g.slug)}"`);
    for (const e of fixtureExamples) expect(html).toContain(`href="${examplePath(e)}"`);
    expect(html).toContain("Forge + Cryptanalysis");
  });
  test("has no script, style or handler, and its Guides nav entry is aria-current true", () => {
    expect(html).not.toMatch(/<script|<style|\sstyle=|\son[a-z]+=/);
    expect(html).toContain('<a href="/packs/" aria-current="true">Guides</a>');
  });
});

describe("the pages and the sitemap", () => {
  test("one page for the index and one for each pack, with a canonical link, a description and the title", () => {
    const pages = buildPackPages(template, packs);
    expect(pages.map((p) => p.path)).toEqual(["/packs/", "/packs/alpha/", "/packs/beta/"]);
    expect(pages.map((p) => p.file)).toEqual([
      "packs/index.html",
      "packs/alpha/index.html",
      "packs/beta/index.html",
    ]);
    const alpha = pages[1]?.html ?? "";
    expect(alpha).toContain(
      '<link rel="canonical" href="https://forge.darkcollective.com/packs/alpha/" />',
    );
    expect(alpha).toContain('<meta name="description" content="Does alpha things." />');
    expect(alpha).toContain("<title>Alpha &lt;b&gt; pack | Forge</title>");
  });
  test("the sitemap paths are the index, each pack, and every guide and pack example", () => {
    expect(packSitemapPaths(packs)).toEqual([
      "/packs/",
      "/packs/alpha/",
      ...fixtureGuides.map((g) => guidePath(g.pack, g.slug)),
      ...fixtureExamples.map((e) => examplePath(e)),
      "/packs/beta/",
    ]);
  });
});

describe("used-in.json", () => {
  const file = buildUsedIn(fixtureGuides);
  test("has the format of section 8.4 (b), keyed by operation in name order", () => {
    expect(file.v).toBe(1);
    const keys = Object.keys(file.ops);
    expect(keys.length).toBeGreaterThan(0);
    expect(keys).toEqual([...keys].sort());
    for (const entries of Object.values(file.ops)) {
      for (const e of entries) {
        expect(Object.keys(e).sort()).toEqual(["guide", "pack", "question", "stage", "title"]);
        expect(typeof e.stage).toBe("number");
      }
    }
  });
  test("holds exactly the operations the stages use, each stage once", () => {
    const g = fixtureGuides[0];
    const first = g?.stages[0];
    expect(first).toBeDefined();
    const ops = JSON.stringify(first?.recipe).match(/"op":"([^"]+)"/g) ?? [];
    expect(ops.length).toBeGreaterThan(0);
    const q = /"op":"([^"]+)"/.exec(ops[0] ?? "")?.[1] as string;
    expect(file.ops[q]).toContainEqual({
      pack: g?.pack,
      guide: g?.slug,
      title: g?.meta.title,
      stage: 1,
      question: first?.meta.question,
    });
    const counted = (file.ops[q] ?? []).filter((e) => e.stage === 1).length;
    expect(counted).toBe(1);
  });
  test("no guides, no operations; the same guides give the same bytes", () => {
    expect(buildUsedIn([])).toEqual({ v: 1, ops: {} });
    expect(JSON.stringify(buildUsedIn(fixtureGuides))).toBe(JSON.stringify(file));
  });
  test("the search entry of a guide has its page, pack, title, summary and the stage questions", () => {
    const g = fixtureGuides[0];
    if (g === undefined) throw new Error("no fixture guide");
    expect(searchGuide(g)).toEqual({
      path: guidePath(g.pack, g.slug),
      pack: g.pack,
      title: g.meta.title,
      summary: g.meta.summary,
      stages: g.stages.map((s) => ({ n: s.n, question: s.meta.question })),
    });
  });
});
