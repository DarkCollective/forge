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
// The Examples pages (UI.md section 8.3), checked against real runs. Every directory under pages/examples/ that has an
// example.json is an example: this test bakes its recipe in node (through the Relix pack's worker when the recipe has
// Relix steps), asks the pack's viewer for the Relix text, and checks that every generated file of the directory is what
// those runs and the example's own files give: result.json, relix.txt, the page index.html (made from the one template and
// the files, and its Open in Forge link, compared by what it opens) and the index page, and that the sitemap lists them.
// Adding an example needs no change here. To write the generated files after a change to an example, the catalogue or the
// engine (after `npm run build`, which the pack's worker and the catalogues come from):
//
//   FORGE_EXAMPLES_WRITE=1 npx vitest run --project web examples
//
// The test then writes the files and passes; run it again without the variable to check.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import { generate } from "../../../../packages/packs/dist/gen/generate.js";
import type { PackManifest, WorkerPackEntry } from "@forge/packs";
import type { Catalogue } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import type { Recipe } from "@forge/recipe";
import { createBakerCore } from "@forge/worker";
import type { Baker } from "@forge/worker";
import * as prettier from "prettier";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { catalogueWithPack, exampleFragment, fragmentDiffers } from "./examples.js";
import type { ExampleSources } from "./examples.js";
import { listExamples, readExample } from "./examples-fs.js";
import type { ExampleFiles, ResultFile } from "./examples-fs.js";
import {
  clearNotice,
  examplePage,
  indexPage,
  sitemapWith,
  usedOps,
  usesRelix,
} from "./examples-page.js";
import type { PageEnv } from "./examples-page.js";
import { pageInputs } from "../../vite.pages.js";
import { escapeText } from "./html.js";
import { relixReferenceUrl } from "./relix-links.js";
import { slugSegment } from "./slug.js";

const requireFromHere = createRequire(import.meta.url);
const here = (p: string): string => fileURLToPath(new URL(p, import.meta.url));
const examplesDir = here("../../pages/examples/");
const sitemapFile = here("../../public/sitemap.xml");
const WRITE = process.env["FORGE_EXAMPLES_WRITE"] === "1";

const core = JSON.parse(
  readFileSync(requireFromHere.resolve("@forge/ops/catalogue.json"), "utf8"),
) as Catalogue;
// The pack's catalogue fragment is made here, by the generator `npm run packs:gen` runs, so that this test needs no
// `npm run build` (CI runs the tests before it): only the built packages and packs that `npm run typecheck` leaves.
const repoRoot = here("../../../../").replace(/\/$/, "");
const generated = await generate({ repoRoot, corePinsRoot: `${repoRoot}/packages/ops` });
const relixFragment = generated.fragments.find((f) => f.id === "relix");
if (relixFragment === undefined) {
  throw new Error(`no relix fragment: ${JSON.stringify(generated.problems)}`);
}
const fragment = JSON.parse(relixFragment.catalogue) as Catalogue;
const withRelix = catalogueWithPack(core, fragment);
const reference = JSON.parse(
  readFileSync(here("../../../../packs/relix/gen/relix-reference.json"), "utf8"),
) as { words: Record<string, string[]> };
const template = readFileSync(`${examplesDir}template.html`, "utf8");

const qnames = (c: Catalogue): Set<string> => new Set(c.ops.map((o) => `${o.vocab}:${o.name}`));
const env: PageEnv = { knownOps: qnames(withRelix), relixWords: reference.words };

/** The catalogue that the link of an example is encoded against: the core one, plus the Relix fragment when it needs it. */
const catalogueOf = (ex: ExampleFiles): Catalogue => (usesRelix(ex.recipe) ? withRelix : core);
const sourcesOf = (ex: ExampleFiles): ExampleSources => ({
  recipe: ex.recipe as Recipe,
  input: ex.input,
  tabs: ex.tabs,
});

/** The text a file has after the formatter of the repository (`npm run lint` checks it). */
async function formatted(text: string, file: string): Promise<string> {
  const config = await prettier.resolveConfig(file);
  return prettier.format(text, { ...config, filepath: file });
}

const slugs = listExamples();
const load = (): ExampleFiles[] => slugs.map((s) => readExample(s));

// ---------------------------------------------------------------------------------------------
// Real runs: the bakers and what they give
// ---------------------------------------------------------------------------------------------

let relixBaker: Baker | null = null;
let coreBaker: Baker | null = null;

async function makeBaker(packs: string[]): Promise<Baker> {
  const manifest = JSON.parse(
    readFileSync(here("../../../../packs/relix/manifest.json"), "utf8"),
  ) as PackManifest;
  const entry: WorkerPackEntry = {
    requires: [],
    vocabularies: ["relix"],
    kinds: ["relation", "relix-expr"],
    effects: [],
    conversions: manifest.conversions ?? [],
    load: () => import("@forge/pack-relix/worker"),
  };
  const loader = createPackLoader({
    core: createNodeProvider(here("../../../../packages/ops")),
    packs: { relix: entry },
  });
  const baker = createBakerCore({ packLoader: loader, hardKill: true });
  await baker.init({ packs });
  return baker;
}

/** What an example's recipe gives when it runs, and the text of its Relix view. */
interface Run {
  readonly result: ResultFile;
  readonly relixText: string | null;
}
const runs = new Map<string, Run>();
/** Whether the final value of an example is a str, int, num or bool: it has no bytes view in the app. */
const scalar = new Map<string, boolean>();

async function run(ex: ExampleFiles): Promise<Run> {
  const relix = usesRelix(ex.recipe);
  let baker: Baker;
  if (relix) baker = relixBaker ??= await makeBaker(["relix"]);
  else baker = coreBaker ??= await makeBaker([]);
  // The first bake of a process loads the engine and the ops it calls lazily, which on a busy machine can use up the
  // time limit of the bake itself. That is a slow start and not a fault of the example: a bake that ends on the time
  // limit is run again, the second time with everything loaded.
  const bakeOnce = (): ReturnType<Baker["bake"]> =>
    baker.bake(ex.recipe, ex.input ?? new Uint8Array(), {
      inputs: ex.tabs.map((t) => ({ name: t.name, bytes: t.bytes })),
    });
  let baked = await bakeOnce();
  for (let again = 0; again < 2 && !baked.ok && baked.error.code === "E_LIMIT_TIME"; again++) {
    baked = await bakeOnce();
  }
  expect(baked.ok ? null : baked.error, `${ex.slug}: the pipeline runs`).toBeNull();
  const output = (baked as { output: Record<string, unknown> }).output;
  // What the output pane shows for each type of final value: bytes as text or hex, a str, int, num or bool as its text, and
  // a relation as a table. A value that is not bytes is written to result.json as the UTF-8 bytes of its text, so that one
  // file shape serves the page and the end-to-end spec (the view of such a result is `text`).
  let result: ResultFile;
  const kind = output["kind"];
  if (kind === "bytes") {
    result = {
      kind: "bytes",
      hex: Buffer.from(output["bytes"] as Uint8Array).toString("hex"),
      text: output["text"] as string | null,
    };
  } else if (kind === "str" || kind === "int" || kind === "num" || kind === "bool") {
    const text =
      kind === "str" || kind === "int" ? (output["text"] as string) : String(output["value"]);
    result = { kind: "bytes", hex: Buffer.from(text, "utf8").toString("hex"), text };
  } else {
    const table = JSON.parse(output["text"] as string) as {
      columns: { name: string }[];
      rows: unknown[][];
    };
    result = { kind: "table", columns: table.columns, rows: table.rows };
  }
  scalar.set(ex.slug, kind !== "bytes" && kind !== "ext");
  let relixText: string | null = null;
  if (relix) {
    // The text of "View as text" > Relix: the request the dialog sends, answered by the pack's viewer in the worker.
    const view = await baker.extView?.({
      kind: "relix",
      payload: JSON.stringify({
        recipe: ex.recipe,
        spelling: "keywords",
        includeData: false,
        tabs: [],
      }),
    });
    expect(view?.status, `${ex.slug}: the Relix view`).toBe("ok");
    relixText = view?.status === "ok" ? view.text : null;
  }
  return { result, relixText };
}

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
  // Bake every example. With the write switch, write what the runs gave and the pages made from it.
  for (const ex of load()) runs.set(ex.slug, await run(ex));
  if (!WRITE) return;
  for (const ex of load()) {
    const done = runs.get(ex.slug) as Run;
    const resultFile = `${ex.dir}/result.json`;
    writeFileSync(resultFile, await resultText(done.result, resultFile));
    if (done.relixText !== null) writeFileSync(`${ex.dir}/relix.txt`, done.relixText);
  }
  const written = load();
  for (const ex of written) {
    const file = `${ex.dir}/index.html`;
    writeFileSync(
      file,
      await formatted(examplePage(template, ex, await fragmentFor(ex), env), file),
    );
  }
  const indexFile = `${examplesDir}index.html`;
  writeFileSync(indexFile, await formatted(indexPage(template, written, env), indexFile));
  writeFileSync(sitemapFile, sitemapWith(readFileSync(sitemapFile, "utf8"), slugs));
}, 300_000);

afterAll(async () => {
  await relixBaker?.dispose();
  await coreBaker?.dispose();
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
  expect(slugs.length).toBeGreaterThan(0);
  for (const ex of load()) {
    expect(ex.pageHtml, `${ex.slug}: index.html is missing: run the refresh`).not.toBeNull();
    expect(ex.result, `${ex.slug}: result.json is missing: run the refresh`).not.toBeNull();
  }
});

describe.each(slugs)("the example %s", (slug) => {
  const ex = (): ExampleFiles => readExample(slug);

  test("the tags say whether the pipeline has Relix steps, and the Relix text exists only then", () => {
    const e = ex();
    expect(e.meta.tags.includes("Relix")).toBe(usesRelix(e.recipe));
    expect(e.relixText === null).toBe(!usesRelix(e.recipe));
  });

  test("the prose is trusted markup without scripts, styles or handlers", () => {
    for (const [name, text] of Object.entries(ex().prose)) {
      expect(text, `${slug}: prose section ${name}`).not.toMatch(FORBIDDEN);
      expect(text, `${slug}: prose section ${name} is empty`).not.toBe("");
    }
  });

  test("the pipeline runs to the result that result.json holds", async () => {
    const e = ex();
    const done = runs.get(slug) as Run;
    const file = `${e.dir}/result.json`;
    expect(
      readFileSync(file, "utf8"),
      "result.json is stale: FORGE_EXAMPLES_WRITE=1 refreshes it",
    ).toBe(await resultText(done.result, file));
  });

  test("the Relix text is the printer's text of the pipeline", () => {
    const e = ex();
    const done = runs.get(slug) as Run;
    expect(e.relixText, "relix.txt is stale: FORGE_EXAMPLES_WRITE=1 refreshes it").toBe(
      done.relixText,
    );
  });

  test("the page is what the template, the files and the runs give", async () => {
    const e = ex();
    const file = `${e.dir}/index.html`;
    const expected = await formatted(examplePage(template, e, await fragmentFor(e), env), file);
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
    expect(hasCanonical(html, `https://forge.darkcollective.com/examples/${slug}/`)).toBe(true);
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
    const ops = usedOps(e.recipe, env, slug);
    expect(ops.length).toBeGreaterThan(0);
    for (const op of ops) {
      const here = `/ops/${slugSegment(op.vocab)}/${slugSegment(op.name)}/`;
      expect(
        found.map((a) => a.href),
        `${op.qname}: the link to its reference page`,
      ).toContain(here);
      expect(found.find((a) => a.href === here)?.text).toBe(op.qname);
      if (op.vocab !== "relix") continue;
      for (const key of reference.words[op.name] ?? []) {
        const url = relixReferenceUrl(key);
        expect(url, `${op.qname}: a reference link for ${key}`).not.toBeNull();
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
    expect(e.result?.kind).toBe(e.meta.result.view === "table" ? "table" : "bytes");
    // The pane has a hex view for bytes only; a str, int, num or bool is shown as its text.
    if (scalar.get(slug) === true) expect(e.meta.result.view).toBe("text");
  });
});

// ---------------------------------------------------------------------------------------------
// The index, the build and the sitemap
// ---------------------------------------------------------------------------------------------

describe("the index of the examples", () => {
  test("is what the template and the examples give", async () => {
    const file = `${examplesDir}index.html`;
    const expected = await formatted(indexPage(template, load(), env), file);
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
    expect(hrefs).toEqual(slugs.map((s) => `/examples/${s}/`));
    for (const ex of load()) {
      expect(html).toContain(escapeText(ex.meta.title));
      expect(html).toContain(escapeText(ex.meta.tags.join(" + ")));
      for (const op of usedOps(ex.recipe, env, ex.slug)) expect(html).toContain(op.qname);
    }
  });

  test("the build has an entry for the index and for every example", () => {
    expect(
      Object.keys(pageInputs).filter((k) => k === "examples" || k.startsWith("examples/")),
    ).toEqual(["examples", ...slugs.map((s) => `examples/${s}`)]);
    for (const [key, file] of Object.entries(pageInputs)) {
      if (key.startsWith("examples/")) expect(file).toBe(`./pages/${key}/index.html`);
    }
  });

  test("the sitemap lists the index and every example", () => {
    const sitemap = readFileSync(sitemapFile, "utf8");
    expect(sitemap, "the sitemap is stale: FORGE_EXAMPLES_WRITE=1 refreshes it").toBe(
      sitemapWith(sitemap, slugs),
    );
    for (const s of slugs) {
      expect(sitemap).toContain(`<loc>https://forge.darkcollective.com/examples/${s}/</loc>`);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// What the two first examples are meant to show
// ---------------------------------------------------------------------------------------------

describe.skipIf(!slugs.includes("webhook-bursts"))("the example webhook-bursts", () => {
  test("runs, with its fl.* calls, to the two worst bursts of each region, the customers pseudonymised", () => {
    const r = (runs.get("webhook-bursts") as Run).result;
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
    const r = (runs.get("webhook-bursts") as Run).result as Extract<ResultFile, { kind: "table" }>;
    expect(r.rows.map((x) => x[1])).toContain(wanted);
    expect(JSON.stringify(r)).not.toContain("example.com");
  });

  test("the Relix text is the printer's: one query, no FL calls lost", () => {
    const text = (runs.get("webhook-bursts") as Run).relixText ?? "";
    expect(text).toMatch(/^(--.*\n)*query \{/m);
    expect(text).toContain("SESSIONIZE");
    expect(text).toContain("fl.sha2.digest");
  });
});

describe.skipIf(!slugs.includes("gunzip-log"))("the example gunzip-log", () => {
  test("is Forge only and gives the log text", () => {
    const e = readExample("gunzip-log");
    expect(e.meta.tags).toEqual(["Forge"]);
    const r = (runs.get("gunzip-log") as Run).result as Extract<ResultFile, { kind: "bytes" }>;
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
