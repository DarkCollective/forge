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
// The Examples pages (UI.md sections 8.3 and 8.4), checked against real runs. Every directory under pages/examples/ that has
// an example.json is an example, and so is every directory `packs/<id>/examples/<slug>/` of a stable pack (and of the fixture
// pack under testdata/): this test runs its pipeline in node with the workers of the packs the pipeline needs and their
// closure (content-harness.ts), asks the Relix pack's viewer for the Relix text when the pipeline has Relix steps, and checks
// that every generated file of the example is what those runs and the example's own files give: result.json, relix.txt, the
// page index.html (made from the one template and the files, and its Open in Forge link, compared by what it opens) and, for
// the core examples and the index page. The generated files of a pack's example are in
// apps/web/pages/packs/<id>/examples/<slug>/, never in the pack. Adding an example needs no change here. To write the
// generated files after a change to an example, the catalogue or the engine (after `npm run build`, which the pack workers and
// the catalogues come from):
//
//   FORGE_EXAMPLES_WRITE=1 npx vitest run --project web examples guides
//
// The test then writes the files and passes; run it again without the variable to check.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Catalogue } from "@forge/ops";
import type { Recipe } from "@forge/recipe";
import * as prettier from "prettier";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createHarness, treeDigest, writeGenerated } from "./content-harness.js";
import type { Run } from "./content-harness.js";
import { CONTENT_ROOTS, generatedOrphans, packExamples, readPacks } from "./content-fs.js";
import type { ContentRoots } from "./content-fs.js";
import { exampleFragment, fragmentDiffers } from "./examples.js";
import type { ExampleSources } from "./examples.js";
import { countSteps, flatSteps, listExamples, opNames, readExample } from "./examples-fs.js";
import { countSteps as appCountSteps } from "../state/recipe-ops.js";
import type { Step } from "@forge/recipe";
import type { ExampleFiles, ResultFile } from "./examples-fs.js";
import {
  clearNotice,
  examplePage,
  examplePath,
  indexPage,
  usedOps,
  usesRelix,
} from "./examples-page.js";
import { generatedPageEntries } from "./content-fs.js";
import { pageInputs } from "../../vite.pages.js";
import { escapeText } from "./html.js";
import { relixReferenceUrl } from "./relix-links.js";
import { slugSegment } from "./slug.js";

const here = (p: string): string => fileURLToPath(new URL(p, import.meta.url));
const examplesDir = here("../../pages/examples/");
const WRITE = process.env["FORGE_EXAMPLES_WRITE"] === "1";

/** The fixture pack (testdata/packs/<id>/): a guide and an example, with their generated files in testdata/generated/. */
const FIXTURE: ContentRoots = {
  packsDir: here("./testdata/packs"),
  generatedDir: here("./testdata/generated"),
};
const SOURCE_DIRS = [CONTENT_ROOTS.packsDir, FIXTURE.packsDir];
const sourcesDigest = (): string =>
  treeDigest(
    SOURCE_DIRS.flatMap((root) =>
      readPacks({ packsDir: root, generatedDir: "" }).flatMap((p) => [
        `${root}/${p.id}/examples`,
        `${root}/${p.id}/guides`,
      ]),
    ),
  );
const digestBefore = sourcesDigest();

// The catalogues and the workers are made here, by the generator `npm run packs:gen` runs, so that this test needs no
// `npm run build` (CI runs the tests before it): only the built packages and packs that `npm run typecheck` leaves.
const harness = await createHarness();
const packNames = new Map(readPacks(CONTENT_ROOTS).map((p) => [p.id, p.name]));
const template = readFileSync(`${examplesDir}template.html`, "utf8");

/** An example and where it lives: the core directory, the packs of this checkout, or the fixture. */
interface Item {
  readonly ex: ExampleFiles;
  /** The pack roots it was read from; null for a core example. */
  readonly roots: ContentRoots | null;
}
const key = (ex: ExampleFiles): string => `${ex.pack ?? "core"}/${ex.slug}`;

const coreSlugs = listExamples();
const load = (): Item[] => [
  ...coreSlugs.map((s) => ({ ex: readExample(s), roots: null })),
  ...packExamples(CONTENT_ROOTS).map((ex) => ({ ex, roots: CONTENT_ROOTS })),
  ...packExamples(FIXTURE).map((ex) => ({ ex, roots: FIXTURE })),
];
/** The examples that the index of /examples/ lists: the core ones and those of the packs of this checkout, not the fixture. */
const listed = (): ExampleFiles[] =>
  load()
    .filter((i) => i.roots !== FIXTURE)
    .map((i) => i.ex);
const keys = load().map((i) => key(i.ex));

/** The packs a pipeline needs (its operations' packs), the catalogue its link is encoded against and the page facts. */
const packsOf = (ex: ExampleFiles): string[] => harness.packsOf(ex.recipe);
const catalogueOf = (ex: ExampleFiles): Catalogue => harness.catalogueFor(packsOf(ex));
const envOf = (ex: ExampleFiles) => harness.pageEnv(packsOf(ex));
const sourcesOf = (ex: ExampleFiles): ExampleSources => ({
  recipe: ex.recipe as Recipe,
  input: ex.input,
  tabs: ex.tabs,
});
/** The tags an example must have: "Forge" and the name of each pack its pipeline needs, in id order. */
const derivedTags = (ex: ExampleFiles): string[] => [
  "Forge",
  ...packsOf(ex).map((id) => packNames.get(id) ?? id),
];

/** The text a file has after the formatter of the repository (`npm run lint` checks it). */
async function formatted(text: string, file: string): Promise<string> {
  const config = await prettier.resolveConfig(file);
  return prettier.format(text, { ...config, filepath: file });
}

// ---------------------------------------------------------------------------------------------
// Real runs: what each pipeline gives
// ---------------------------------------------------------------------------------------------

const runs = new Map<string, Run>();

const resultText = (r: ResultFile, file: string): Promise<string> =>
  formatted(JSON.stringify(r), file);

/** The anchors of some markup: the formatter breaks tags across lines, so they are read by attribute and not by text. */
interface Anchor {
  readonly href: string;
  readonly rel: string | null;
  readonly text: string;
}
function anchors(html: string): Anchor[] {
  return [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/g)].map((m) => ({
    href: /\bhref="([^"]*)"/.exec(m[1] as string)?.[1] ?? "",
    rel: /\brel="([^"]*)"/.exec(m[1] as string)?.[1] ?? null,
    text: (m[2] as string)
      .replace(/<[^>]*>/g, "")
      .replace(/\s+/g, " ")
      .trim(),
  }));
}

/** The part of a page between `<main` and `</main>`. */
const mainOf = (html: string): string =>
  html.slice(html.indexOf("<main"), html.indexOf("</main>") + "</main>".length);

/** The link of a page: the fragment after `/#` in the Open in Forge link. */
function linkOf(html: string | null): string | null {
  const link = anchors(html ?? "").find(
    (a) => a.text === "Open in Forge" && a.href.startsWith("/#"),
  );
  return link === undefined ? null : link.href.slice(2).replaceAll("&amp;", "&");
}

/** The fragment a page is made with: the one it has when that still opens the example, else a new one. */
async function fragmentFor(ex: ExampleFiles): Promise<string> {
  const committed = linkOf(ex.pageHtml);
  const sources = sourcesOf(ex);
  const catalogue = catalogueOf(ex);
  if (committed !== null && (await fragmentDiffers(committed, sources, catalogue)).length === 0) {
    return committed;
  }
  return exampleFragment(sources, catalogue);
}

beforeAll(async () => {
  // Run every example. With the write switch, write what the runs gave and the pages made from it.
  for (const { ex } of load()) runs.set(key(ex), await harness.runPipeline(key(ex), ex));
  if (!WRITE) return;
  for (const { ex } of load()) {
    const done = runs.get(key(ex)) as Run;
    const resultFile = `${ex.outDir}/result.json`;
    writeGenerated(resultFile, await resultText(done.result, resultFile), SOURCE_DIRS);
    if (done.relixText !== null) {
      writeGenerated(`${ex.outDir}/relix.txt`, done.relixText, SOURCE_DIRS);
    }
  }
  for (const { ex } of load()) {
    const file = `${ex.outDir}/index.html`;
    const page = examplePage(template, ex, await fragmentFor(ex), envOf(ex));
    writeGenerated(file, await formatted(page, file), SOURCE_DIRS);
  }
  const indexFile = `${examplesDir}index.html`;
  const index = indexPage(template, listed(), harness.pageEnv(harness.packIds));
  writeGenerated(indexFile, await formatted(index, indexFile), SOURCE_DIRS);
}, 300_000);

afterAll(async () => {
  await harness.dispose();
});

// ---------------------------------------------------------------------------------------------
// The checks of every example
// ---------------------------------------------------------------------------------------------

/** Whether a page has the canonical link: the formatter may break the tag across lines, so it is read by its attributes. */
function hasCanonical(html: string, url: string): boolean {
  return [...html.matchAll(/<link\b([^>]*)>/g)].some(
    (m) =>
      /\brel="canonical"/.test(m[1] as string) &&
      new RegExp(`\\bhref="${url.replaceAll(".", "\\.")}"`).test(m[1] as string),
  );
}

/** Markup that a page must not hold: the CSP of the app (UI.md section 4) refuses it and the page needs none of it. */
const FORBIDDEN =
  /<script|<style|<iframe|<object|<embed|\sstyle\s*=|\son[a-z]+\s*=|javascript:|<form|<link|<meta/i;

test("there is at least one example, and each directory has the files an example needs", () => {
  expect(coreSlugs.length).toBeGreaterThan(0);
  for (const { ex } of load()) {
    expect(ex.pageHtml, `${key(ex)}: index.html is missing: run the refresh`).not.toBeNull();
    expect(ex.result, `${key(ex)}: result.json is missing: run the refresh`).not.toBeNull();
  }
});

test("the fixture pack has an example, so that the examples of a pack are tested", () => {
  expect(packExamples(FIXTURE).length).toBeGreaterThan(0);
});

describe.each(keys)("the example %s", (name) => {
  const ex = (): ExampleFiles => load().find((i) => key(i.ex) === name)?.ex as ExampleFiles;

  test("the tags are Forge and the packs the pipeline needs, and the Relix text exists only for Relix steps", () => {
    const e = ex();
    expect(e.meta.tags).toEqual(derivedTags(e));
    expect(e.relixText === null).toBe(!usesRelix(e.recipe));
  });

  test("the prose is trusted markup without scripts, styles or handlers", () => {
    for (const [section, text] of Object.entries(ex().prose)) {
      expect(text, `${name}: prose section ${section}`).not.toMatch(FORBIDDEN);
      expect(text, `${name}: prose section ${section} is empty`).not.toBe("");
    }
  });

  test("the pipeline runs to the result that result.json holds", async () => {
    const e = ex();
    const done = runs.get(name) as Run;
    const file = `${e.outDir}/result.json`;
    expect(
      readFileSync(file, "utf8"),
      "result.json is stale: FORGE_EXAMPLES_WRITE=1 refreshes it",
    ).toBe(await resultText(done.result, file));
  });

  test("the Relix text is the printer's text of the pipeline", () => {
    const e = ex();
    const done = runs.get(name) as Run;
    expect(e.relixText, "relix.txt is stale: FORGE_EXAMPLES_WRITE=1 refreshes it").toBe(
      done.relixText,
    );
  });

  test("the page is what the template, the files and the runs give", async () => {
    const e = ex();
    const file = `${e.outDir}/index.html`;
    const expected = await formatted(
      examplePage(template, e, await fragmentFor(e), envOf(e)),
      file,
    );
    expect(e.pageHtml, "the page is stale: FORGE_EXAMPLES_WRITE=1 refreshes it").toBe(expected);
  });

  test("the link opens this pipeline, this input and these tabs, and nothing else", async () => {
    const e = ex();
    const committed = linkOf(e.pageHtml);
    expect(committed, "the page has no Open in Forge link").not.toBeNull();
    expect(
      await fragmentDiffers(committed as string, sourcesOf(e), catalogueOf(e)),
      "the link is stale: FORGE_EXAMPLES_WRITE=1 refreshes it",
    ).toEqual([]);
  });

  test("the page has one h1, its canonical link, the note about the link and no script of its own", () => {
    const e = ex();
    const html = e.pageHtml as string;
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    expect(hasCanonical(html, `https://forge.darkcollective.com${examplePath(e)}`)).toBe(true);
    expect(html).toMatch(/<meta\s+name="description"\s+content="[^"]+"/);
    expect(html).toMatch(/in the clear/);
    expect(html).toContain('<main id="main"');
    expect(html).toContain('class="skip-link"');
    expect([...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0])).toEqual([
      '<script type="module" src="/pages/shared/theme.ts">',
    ]);
    expect(html).not.toMatch(/<style|\sstyle\s*=|\son[a-z]+\s*=|javascript:/i);
    expect(html).toMatch(/aria-current="true">Examples<\/a>/);
  });

  test("every operation it uses links to its reference page, and a Relix word also to the Relix site", () => {
    const e = ex();
    const main = mainOf(e.pageHtml as string);
    const found = anchors(main);
    const env = envOf(e);
    const ops = usedOps(e.recipe, env, name);
    expect(ops.length).toBeGreaterThan(0);
    for (const op of ops) {
      const here = `/ops/${slugSegment(op.vocab)}/${slugSegment(op.name)}/`;
      expect(
        found.map((a) => a.href),
        `${op.qname}: the link to its reference page`,
      ).toContain(here);
      expect(found.find((a) => a.href === here)?.text).toBe(op.qname);
      if (op.vocab !== "relix") continue;
      for (const docKey of env.relixWords[op.name] ?? []) {
        const url = relixReferenceUrl(docKey);
        expect(url, `${op.qname}: a reference link for ${docKey}`).not.toBeNull();
        expect(url).toMatch(/^https:\/\/relix\.darkcollective\.com\/reference\/.+\.html$/);
        const link = found.find((a) => a.href === url);
        expect(link, `${op.qname}: the link to ${url}`).toBeDefined();
        expect(link?.rel).toBe("noopener noreferrer");
      }
    }
    // Every link of the page that leaves the site is labelled with its host, and safe.
    for (const a of found.filter((x) => /^https?:/.test(x.href))) {
      expect(a.rel, a.href).toBe("noopener noreferrer");
      expect(main, a.href).toContain(`(external site: ${new URL(a.href).host})`);
    }
  });

  test("the result is shown as the example says", () => {
    const e = ex();
    const html = e.pageHtml as string;
    expect(html).toContain(escapeText(e.meta.result.caption));
    // A table is shown as a table, a record or a list (kind value) as text, and bytes as text or hex.
    expect(e.result?.kind).toBe(
      e.meta.result.view === "table" ? "table" : e.result?.kind === "value" ? "value" : "bytes",
    );
    if (e.result?.kind === "value") expect(e.meta.result.view).toBe("text");
    // The pane has a hex view for bytes only; a str, int, num or bool is shown as its text.
    if ((runs.get(name) as Run).scalar) expect(e.meta.result.view).toBe("text");
  });
});

// ---------------------------------------------------------------------------------------------
// The index and the build
// ---------------------------------------------------------------------------------------------

describe("the index of the examples", () => {
  test("is what the template and the examples give", async () => {
    const file = `${examplesDir}index.html`;
    const expected = await formatted(
      indexPage(template, listed(), harness.pageEnv(harness.packIds)),
      file,
    );
    expect(
      readFileSync(file, "utf8"),
      "the index is stale: FORGE_EXAMPLES_WRITE=1 refreshes it",
    ).toBe(expected);
  });

  test("has one card per example, in order, with its title as a link, its tag and what it uses", () => {
    const html = readFileSync(`${examplesDir}index.html`, "utf8");
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    expect(hasCanonical(html, "https://forge.darkcollective.com/examples/")).toBe(true);
    expect(html).toContain('aria-current="page">Examples</a>');
    const hrefs = [...html.matchAll(/<h2>([\s\S]*?)<\/h2>/g)].map(
      (m) => anchors(m[1] as string)[0]?.href,
    );
    expect(hrefs).toEqual(listed().map(examplePath));
    for (const e of listed()) {
      expect(html).toContain(escapeText(e.meta.title));
      expect(html).toContain(escapeText(e.meta.tags.join(" + ")));
      for (const op of usedOps(e.recipe, envOf(e), key(e))) expect(html).toContain(op.qname);
    }
  });

  test("the build has an entry for the index and for every example, core and pack", () => {
    const entries = Object.keys(pageInputs).filter(
      (k) => k === "examples" || k.startsWith("examples/") || /^packs\/[^/]+\/examples\//.test(k),
    );
    const wanted = [
      "examples",
      ...coreSlugs.map((s) => `examples/${s}`),
      ...packExamples(CONTENT_ROOTS).map((e) => `packs/${e.pack}/examples/${e.slug}`),
    ];
    expect([...entries].sort()).toEqual([...wanted].sort());
    for (const [k, file] of Object.entries(pageInputs)) {
      if (k.startsWith("examples/")) expect(file).toBe(`./pages/${k}/index.html`);
    }
    // The same rule for the fixture: each example with a generated page is an entry.
    const fixture = Object.keys(generatedPageEntries(FIXTURE).entries).filter((k) =>
      k.includes("/examples/"),
    );
    expect([...fixture].sort()).toEqual(
      packExamples(FIXTURE)
        .map((e) => `packs/${e.pack}/examples/${e.slug}`)
        .sort(),
    );
  });
});

// ---------------------------------------------------------------------------------------------
// The tree: no orphan, and the refresh leaves the packs alone
// ---------------------------------------------------------------------------------------------

describe("the generated files of the packs", () => {
  test("every generated directory has its source: no orphan", () => {
    expect(generatedOrphans(CONTENT_ROOTS)).toEqual([]);
    expect(generatedOrphans(FIXTURE)).toEqual([]);
  });

  test("the refresh never writes a file of a pack", () => {
    // What the refresh wrote, if it ran, is in the generated directories; the sources are as they were at the start.
    expect(sourcesDigest()).toBe(digestBefore);
    const inPack = `${FIXTURE.packsDir}/cryptanalysis/examples/x/result.json`;
    expect(() => writeGenerated(inPack, "{}", SOURCE_DIRS)).toThrow(/never writes into a pack/);
    expect(() =>
      writeGenerated(`${CONTENT_ROOTS.packsDir}/relix/guides/x/index.html`, "", SOURCE_DIRS),
    ).toThrow(/never writes into a pack/);
  });
});

// ---------------------------------------------------------------------------------------------
// What the two first examples are meant to show
// ---------------------------------------------------------------------------------------------

describe.skipIf(!coreSlugs.includes("webhook-bursts"))("the example webhook-bursts", () => {
  test("runs, with its fl.* calls, to the two worst bursts of each region, the customers pseudonymised", () => {
    const r = (runs.get("core/webhook-bursts") as Run).result;
    expect(r.kind).toBe("table");
    const table = r as Extract<ResultFile, { kind: "table" }>;
    expect(table.columns.map((c) => c.name)).toEqual([
      "region",
      "customer",
      "burst",
      "failures",
      "attempts",
      "started",
    ]);
    expect(table.rows).toEqual([
      ["APAC", "e245111f6151", 1, 2, 2, "2026-12-01T02:00:00Z"],
      ["APAC", "f9dc7ba56872", 1, 1, 1, "2026-12-01T03:00:00Z"],
      ["EU", "b5fc85e55755", 1, 3, 4, "2026-12-01T09:00:00Z"],
      ["EU", "c828d6b93b6a", 1, 2, 3, "2026-12-01T12:00:00Z"],
      ["NA", "c42f5d0033a8", 1, 4, 4, "2026-12-01T10:00:00Z"],
      ["NA", "c42f5d0033a8", 2, 3, 3, "2026-12-01T16:00:00Z"],
    ]);
  });

  test("a customer is a pseudonym: the first 12 hex digits of the SHA-256 of the address", async () => {
    const { createHash } = await import("node:crypto");
    const wanted = createHash("sha256").update("ada@example.com").digest("hex").slice(0, 12);
    const r = (runs.get("core/webhook-bursts") as Run).result as Extract<
      ResultFile,
      { kind: "table" }
    >;
    expect(r.rows.map((x) => x[1])).toContain(wanted);
    expect(JSON.stringify(r)).not.toContain("example.com");
  });

  test("the Relix text is the printer's: one query, no FL calls lost", () => {
    const text = (runs.get("core/webhook-bursts") as Run).relixText ?? "";
    expect(text).toMatch(/^(--.*\n)*query \{/m);
    expect(text).toContain("SESSIONIZE");
    expect(text).toContain("fl.sha2.digest");
  });
});

describe.skipIf(!coreSlugs.includes("gunzip-log"))("the example gunzip-log", () => {
  test("is Forge only and gives the log text", () => {
    const e = readExample("gunzip-log");
    expect(e.meta.tags).toEqual(["Forge"]);
    const r = (runs.get("core/gunzip-log") as Run).result as Extract<ResultFile, { kind: "bytes" }>;
    expect(r.text).toBe(
      [
        "2026-12-01T09:00:01Z INFO  api started on port 8080",
        "2026-12-01T09:00:07Z WARN  api slow request /export took 2.4s",
        "2026-12-01T09:01:13Z ERROR worker job 4411 failed: timeout after 30s",
        "",
      ].join("\n"),
    );
    expect(e.pageHtml).not.toMatch(/relix/i);
  });
});

// ---------------------------------------------------------------------------------------------
// Regressions of the framework
// ---------------------------------------------------------------------------------------------

/** Pipelines that nest, one for each kind of step that holds steps, and one with all of them. */
const op = (name: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  kind: "op",
  op: name,
  ...extra,
});
const hex = { value: "0a", enc: "hex" };
const NESTED: Record<string, readonly unknown[]> = {
  "an op and a comment and a return": [
    op("text:lower"),
    { kind: "comment", text: "a note" },
    { kind: "return" },
  ],
  "a fork": [{ kind: "fork", split: hex, join: hex, steps: [op("text:lower"), op("text:upper")] }],
  "a subsection": [{ kind: "subsection", pattern: "a", steps: [op("text:lower")] }],
  "a repeat": [{ kind: "repeat", times: 2, steps: [op("text:lower"), op("text:upper")] }],
  "a register": [{ kind: "register", name: "x", steps: [op("text:lower")] }],
  "an if with a regex test and both branches": [
    {
      kind: "if",
      test: { kind: "regex", pattern: "^o" },
      then: [op("text:lower")],
      else: [op("text:upper"), op("text:lower")],
    },
  ],
  "an if with an op test and one branch": [
    {
      kind: "if",
      test: op("regex:test", { params: { pattern: "^o" } }),
      then: [op("text:lower")],
    },
  ],
  "an op with lanes": [
    op("relix:join", {
      pipe: "left",
      right: { steps: [op("text:lower"), op("text:upper")] },
      base: { steps: [op("text:lower")] },
    }),
  ],
  "a fork with an if whose test is an op": [
    {
      kind: "fork",
      split: hex,
      join: hex,
      steps: [
        {
          kind: "if",
          test: op("regex:test", { params: { pattern: "^T" } }),
          then: [op("text:lower")],
          else: [op("text:upper")],
        },
      ],
    },
    op("text:lower"),
  ],
  "every kind inside one another": [
    {
      kind: "fork",
      split: hex,
      join: hex,
      steps: [
        {
          kind: "subsection",
          pattern: "a",
          steps: [
            {
              kind: "repeat",
              times: 2,
              steps: [
                {
                  kind: "register",
                  name: "x",
                  steps: [
                    {
                      kind: "if",
                      test: op("regex:test", { params: { pattern: "a" } }),
                      then: [op("text:lower"), { kind: "comment", text: "c" }],
                      else: [{ kind: "return" }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

describe("the steps of a pipeline are counted as the app draws its cards", () => {
  test.each(Object.entries(NESTED))("%s", (_, steps) => {
    // The app's own count (every step of every list, the test of an if being no step).
    expect(countSteps({ forge: 1, steps })).toBe(appCountSteps(steps as readonly Step[]));
    expect(flatSteps({ forge: 1, steps })).toHaveLength(appCountSteps(steps as readonly Step[]));
  });

  test("a fork with an if whose test is an op has five cards, not six", () => {
    expect(countSteps({ forge: 1, steps: NESTED["a fork with an if whose test is an op"] })).toBe(
      5,
    );
    expect(countSteps({ forge: 1, steps: NESTED["an if with an op test and one branch"] })).toBe(2);
  });

  test("the fixture example with a fork and an if is counted as the app counts it", () => {
    const ex = packExamples(FIXTURE).find((e) => e.slug === "branch-by-line") as ExampleFiles;
    expect(countSteps(ex.recipe)).toBe(5);
    expect(countSteps(ex.recipe)).toBe(
      appCountSteps((ex.recipe as { steps: readonly Step[] }).steps),
    );
  });

  test("a recipe with no steps, or an odd value, has none", () => {
    expect(countSteps({ forge: 1, steps: [] })).toBe(0);
    expect(countSteps(null)).toBe(0);
    expect(countSteps({ steps: [null, 3, { kind: "comment", text: "a" }] })).toBe(1);
  });
});

describe("the operations of a recipe are the ops of its steps, not the parameters", () => {
  test("a parameter called op is not an operation", () => {
    const recipe = {
      forge: 1,
      steps: [op("quantity:arith", { params: { b: "2[T]", op: "mul" } })],
    };
    expect(opNames(recipe)).toEqual(["quantity:arith"]);
  });

  test("a parameter called op is skipped inside a fork, an if and a lane, and the real ops stay in order", () => {
    const recipe = {
      forge: 1,
      steps: [
        {
          kind: "fork",
          split: hex,
          join: hex,
          steps: [op("quantity:arith", { params: { op: "add" } })],
        },
        {
          kind: "if",
          test: op("regex:test", { params: { op: "^T" } }),
          then: [op("quantity:arith", { params: { op: "mul" } })],
          else: [op("text:upper", { params: { op: "lower" } })],
        },
        op("relix:join", {
          pipe: "left",
          params: { op: "concat" },
          right: { steps: [op("text:lower", { params: { op: "upper" } })] },
          base: { steps: [op("text:upper", { params: { op: "lower" } })] },
        }),
      ],
    };
    expect(opNames(recipe)).toEqual([
      "quantity:arith",
      "regex:test",
      "quantity:arith",
      "text:upper",
      "relix:join",
      "text:lower",
      "text:upper",
    ]);
  });

  test("the test of an if is an operation, before its branches, and its params are not read", () => {
    expect(opNames({ forge: 1, steps: NESTED["an if with an op test and one branch"] })).toEqual([
      "regex:test",
      "text:lower",
    ]);
  });

  test("a regex test is no operation", () => {
    expect(
      opNames({ forge: 1, steps: NESTED["an if with a regex test and both branches"] }),
    ).toEqual(["text:lower", "text:upper", "text:lower"]);
  });

  test("every operation of nested steps is found, repeats included, in document order", () => {
    expect(opNames({ forge: 1, steps: NESTED["an op with lanes"] })).toEqual([
      "relix:join",
      "text:lower",
      "text:upper",
      "text:lower",
    ]);
    expect(opNames({ forge: 1, steps: NESTED["a fork with an if whose test is an op"] })).toEqual([
      "regex:test",
      "text:lower",
      "text:upper",
      "text:lower",
    ]);
    expect(opNames({ forge: 1, steps: NESTED["every kind inside one another"] })).toEqual([
      "regex:test",
      "text:lower",
    ]);
  });

  test("a recipe with no steps, or an odd value, has no operations", () => {
    expect(opNames({ forge: 1, steps: [] })).toEqual([]);
    expect(opNames(null)).toEqual([]);
    expect(
      opNames({ steps: [null, 3, { kind: "comment", text: "a" }, { op: "text:lower" }] }),
    ).toEqual([]);
  });
});

describe("the framework", () => {
  test("a canonical link is found however the formatter wraps it", () => {
    const url = "https://forge.darkcollective.com/examples/a-long-slug-of-an-example/";
    expect(hasCanonical(`<link\n  rel="canonical"\n  href="${url}"\n/>`, url)).toBe(true);
    expect(hasCanonical(`<link rel="canonical" href="${url}" />`, url)).toBe(true);
    expect(hasCanonical(`<link rel="canonical" href="${url}x" />`, url)).toBe(false);
  });

  test("a title or caption with an apostrophe is compared as it is written on the page", () => {
    const title = 'Who\'s behind <the> "bursts"?';
    expect(escapeText(title)).toBe("Who&#39;s behind &lt;the&gt; &quot;bursts&quot;?");
    expect(`<h1>${escapeText(title)}</h1>`).toContain(escapeText(title));
  });

  test("fl.<vocab>.<word_with_underscore> is read as the operation with the hyphen", () => {
    const known = new Set([
      "datetime:from-unix",
      "asn1-dump:decode",
      "sha2:digest",
      "relix:project",
    ]);
    const recipe = {
      steps: [
        {
          kind: "op",
          op: "relix:project",
          params: {
            columns:
              "fl.datetime.from_unix(t) -> d, fl.asn1_dump.decode(x) -> y, fl.sha2.digest(z, 1) -> h",
          },
        },
      ],
    };
    const ops = usedOps(recipe, { knownOps: known, relixWords: {} }, "t");
    expect(ops.map((o) => o.qname)).toEqual([
      "relix:project",
      "datetime:from-unix",
      "asn1-dump:decode",
      "sha2:digest",
    ]);
    expect(ops[1]?.via).toEqual(["fl"]);
  });

  test("the note about the clear link agrees in number with the inputs", () => {
    const plain = (html: string): string => html.replace(/<[^>]*>/g, "");
    expect(plain(clearNotice(true, 0))).toContain("the input below is written");
    expect(plain(clearNotice(true, 0))).toContain("It is made up");
    expect(plain(clearNotice(false, 1))).toContain("the input tab below is written");
    expect(plain(clearNotice(false, 1))).toContain("It is made up");
    expect(plain(clearNotice(false, 2))).toContain("the inputs below are written");
    expect(plain(clearNotice(false, 2))).toContain("They are made up");
    expect(plain(clearNotice(true, 1))).toContain("the inputs below are written");
    expect(plain(clearNotice(true, 1))).toContain("They are made up");
  });
});
