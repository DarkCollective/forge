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
// The Guides of the packs (UI.md section 8.4), checked against real runs. Every directory `packs/<id>/guides/<slug>/` of a
// stable pack is a guide, and so is the one of the fixture pack under testdata/. For each stage this test runs the pipeline in
// node with the workers of the packs it needs and their closure (content-harness.ts) and checks the committed result, the
// operations and their packs, the `next` links, the prose, the link and the page; across the tree it checks that nothing
// generated is orphaned and that the refresh leaves the packs alone. Each check is also applied to hostile and stale copies of
// the fixture, so that a check that stops checking fails here. Adding a guide needs no change here. To write the generated files
// after a change (after `npm run build`, which the pack workers and the catalogues come from):
//
//   FORGE_EXAMPLES_WRITE=1 npx vitest run --project web examples guides
//
// The test then writes the files and passes; run it again without the variable to check.
//
// Not here: the check that the page of the pack links to every guide (it needs the pack page, which WP G2 makes), and the
// lines of the build's sitemap for the guides. This test checks the half that is the guides' own: every `guide:<slug>` that
// is named resolves to a guide of the pack, and every guide has a Vite entry.
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as prettier from "prettier";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  CONTENT_ROOTS,
  generatedOrphans,
  generatedPageEntries,
  guidePath,
  listPackExamples,
  listPackGuides,
  packGuides,
  readPackExample,
  readPackGuide,
  readPacks,
} from "./content-fs.js";
import type { ContentRoots } from "./content-fs.js";
import { createHarness, toResult, treeDigest, writeGenerated } from "./content-harness.js";
import { outputText } from "../io/output-model.js";
import type { OutputValue } from "@forge/worker";
import { exampleFragment, fragmentDiffers } from "./examples.js";
import { BODY_MARKER, HEAD_MARKER } from "./build.js";
import { buildPackPages, packFacts, packSitemapPaths, renderPackPage } from "./packs-page.js";
import type { PackContent } from "./packs-page.js";
import { parseProse } from "./examples-fs.js";
import type { ResultFile } from "./examples-fs.js";
import { examplePath, resultCell, resultMarkup, usedOps } from "./examples-page.js";
import {
  derivePacks,
  guideProblems,
  guideRefs,
  inputProblems,
  linkProblems,
  nextProblems,
  numberProblems,
  numbersIn,
  operationProblems,
  proseProblems,
  reachabilityProblems,
  stageSources,
  unshownNumbers,
} from "./guides.js";
import type { GuideEnv } from "./guides.js";
import { parseGuideMeta } from "./guides-fs.js";
import type { GuideFiles, StageFiles } from "./guides-fs.js";
import { guidePage, stepsMarkup } from "./guides-page.js";
import type { GuideContext } from "./guides-page.js";
import { pageInputs } from "../../vite.pages.js";
import { slugSegment } from "./slug.js";
import { escapeText } from "./html.js";

const here = (p: string): string => fileURLToPath(new URL(p, import.meta.url));
const WRITE = process.env["FORGE_EXAMPLES_WRITE"] === "1";

/** The fixture pack (testdata/packs/<id>/): a guide and an example, with their generated files in testdata/generated/. */
const FIXTURE: ContentRoots = {
  packsDir: here("./testdata/packs"),
  generatedDir: here("./testdata/generated"),
};
const FIXTURE_PACK = "cryptanalysis";
const FIXTURE_GUIDE = "reading-a-coincidence";
const SETS: readonly ContentRoots[] = [CONTENT_ROOTS, FIXTURE];
const SOURCE_DIRS = SETS.map((s) => s.packsDir);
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

const harness = await createHarness();
const template = readFileSync(here("../../pages/packs/_template/guide.html"), "utf8");
const packNames = Object.fromEntries(readPacks(CONTENT_ROOTS).map((p) => [p.id, p.name]));
const allOps = harness.pageEnv(harness.packIds).knownOps;

interface Item {
  readonly g: GuideFiles;
  readonly roots: ContentRoots;
}
const load = (): Item[] => SETS.flatMap((roots) => packGuides(roots).map((g) => ({ g, roots })));
const key = ({ g, roots }: Item): string =>
  `${roots === FIXTURE ? "fixture/" : ""}${g.pack}/${g.slug}`;
const keys = load().map(key);

/** The text that the formatter of the repository gives a file. The options come from a fixed path in the checkout, so a copy of the fixture in a temporary directory is formatted as the original is. */
async function formatted(text: string, file: string): Promise<string> {
  const config = await prettier.resolveConfig(here(`./testdata/${file}`));
  return prettier.format(text, { ...config, filepath: here(`./testdata/${file}`) });
}
const resultText = (r: ResultFile): Promise<string> => formatted(JSON.stringify(r), "result.json");

/** What the checks that need no run know: the catalogue of the build and the pack of this guide. */
function envOf(g: GuideFiles, roots: ContentRoots): GuideEnv {
  return {
    knownOps: allOps,
    opPack: harness.opPack,
    opEffects: harness.opEffects,
    allowedPacks: new Set(harness.closure([g.pack])),
    guides: new Set(listPackGuides(roots, g.pack)),
  };
}

/** The Open in Forge links of a page, in order, without `/#`. */
function linksOf(html: string | null): string[] {
  return [...(html ?? "").matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/g)]
    .filter((m) => /Open in Forge/.test(m[2] as string))
    .map((m) => /\bhref="\/#([^"]*)"/.exec(m[1] as string)?.[1]?.replaceAll("&amp;", "&") ?? "");
}

/** What a page needs: the link of each stage (the committed one while it still opens the same thing) and the page facts. */
async function contextOf(g: GuideFiles, roots: ContentRoots): Promise<GuideContext> {
  const committed = linksOf(g.pageHtml);
  const fragments: string[] = [];
  const envs = [];
  for (const s of g.stages) {
    const packs = harness.packsOf(s.recipe);
    const catalogue = harness.catalogueFor(packs);
    const old = committed[s.n - 1];
    fragments.push(
      old !== undefined && (await fragmentDiffers(old, stageSources(s), catalogue)).length === 0
        ? old
        : await exampleFragment(stageSources(s), catalogue),
    );
    envs.push(harness.pageEnv(packs));
  }
  const guideTitles = Object.fromEntries(
    listPackGuides(roots, g.pack).map((slug) => [
      slug,
      readPackGuide(roots, g.pack, slug).meta.title,
    ]),
  );
  return { fragments, packNames, guideTitles, envs };
}

const pageOf = async (g: GuideFiles, roots: ContentRoots): Promise<string> =>
  formatted(guidePage(template, g, await contextOf(g, roots)), "index.html");

/** The problems with the committed result of each stage: stale, or a view that does not fit the result. */
async function resultProblems(g: GuideFiles): Promise<string[]> {
  const out: string[] = [];
  for (const s of g.stages) {
    const done = await harness.runPipeline(`${g.slug} stage ${s.n}`, s);
    const file = `${s.outDir}/result.json`;
    const have = existsSync(file) ? readFileSync(file, "utf8") : null;
    if (have !== (await resultText(done.result))) {
      out.push(`stage ${s.n}: result.json is stale: FORGE_EXAMPLES_WRITE=1 refreshes it`);
    }
    const view = s.meta.result.view;
    // A table is shown as a table, bytes as text or hex, and a record or a list (kind value) as text.
    const fits =
      view === "table"
        ? done.result.kind === "table"
        : done.result.kind === "value"
          ? view === "text"
          : done.result.kind === "bytes";
    if (!fits) {
      out.push(
        `stage ${s.n}: the result is a ${done.result.kind}, so result.view cannot be ${view}`,
      );
    }
    if (done.scalar && view !== "text") {
      out.push(`stage ${s.n}: a str, int, num or bool has no hex view: result.view must be text`);
    }
  }
  return out;
}

/** The problems with the generated page: stale, or a link that no longer opens the stage. */
async function pageProblems(g: GuideFiles, roots: ContentRoots): Promise<string[]> {
  const out: string[] = [];
  if (g.pageHtml !== (await pageOf(g, roots))) {
    out.push("index.html is stale: FORGE_EXAMPLES_WRITE=1 refreshes it");
  }
  const links = linksOf(g.pageHtml);
  for (const s of g.stages) {
    const link = links[s.n - 1];
    if (link === undefined) {
      out.push(`stage ${s.n}: the page has no Open in Forge link`);
      continue;
    }
    const catalogue = harness.catalogueFor(harness.packsOf(s.recipe));
    const differs = await fragmentDiffers(link, stageSources(s), catalogue);
    for (const d of differs) out.push(`stage ${s.n}: ${d}`);
    out.push(...linkProblems(s, link));
  }
  return out;
}

beforeAll(async () => {
  if (!WRITE) return;
  for (const item of load()) {
    for (const s of item.g.stages) {
      const done = await harness.runPipeline(`${item.g.slug} stage ${s.n}`, s);
      const file = `${s.outDir}/result.json`;
      writeGenerated(file, await resultText(done.result), SOURCE_DIRS);
    }
  }
  for (const item of load()) {
    const file = `${item.g.outDir}/index.html`;
    writeGenerated(file, await pageOf(item.g, item.roots), SOURCE_DIRS);
  }
}, 300_000);

afterAll(async () => {
  await harness.dispose();
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------------------------
// Copies of the fixture to damage
// ---------------------------------------------------------------------------------------------

const scratch: string[] = [];

/** A copy of the fixture pack and its generated files in a temporary directory. */
function copyFixture(): ContentRoots {
  const dir = mkdtempSync(join(tmpdir(), "forge-guides-"));
  scratch.push(dir);
  cpSync(FIXTURE.packsDir, join(dir, "packs"), { recursive: true });
  cpSync(FIXTURE.generatedDir, join(dir, "generated"), { recursive: true });
  return { packsDir: join(dir, "packs"), generatedDir: join(dir, "generated") };
}
const guideDir = (roots: ContentRoots): string =>
  join(roots.packsDir, FIXTURE_PACK, "guides", FIXTURE_GUIDE);
const outDirOf = (roots: ContentRoots): string =>
  join(roots.generatedDir, FIXTURE_PACK, "guides", FIXTURE_GUIDE);
const readFixture = (roots: ContentRoots): GuideFiles =>
  readPackGuide(roots, FIXTURE_PACK, FIXTURE_GUIDE);
function edit(file: string, change: (text: string) => string): void {
  writeFileSync(file, change(readFileSync(file, "utf8")));
}

/** The fixture guide, read from the checkout. */
const fixture = (): GuideFiles => readFixture(FIXTURE);
const fixtureEnv = (): GuideEnv => envOf(fixture(), FIXTURE);
const withStage = (g: GuideFiles, n: number, patch: Partial<StageFiles>): GuideFiles => ({
  ...g,
  stages: g.stages.map((s) => (s.n === n ? { ...s, ...patch } : s)),
});
const withNext = (g: GuideFiles, n: number, next: { when: string; to: string }[]): GuideFiles =>
  withStage(g, n, { meta: { ...(g.stages[n - 1] as StageFiles).meta, next } });
const withProse = (g: GuideFiles, name: string, text: string): GuideFiles => ({
  ...g,
  prose: { ...g.prose, [name]: text },
});

// ---------------------------------------------------------------------------------------------
// The checks of every guide
// ---------------------------------------------------------------------------------------------

test("the fixture pack has a guide of two stages with a next link, so that the guides of a pack are tested", () => {
  const g = fixture();
  expect(g.stages).toHaveLength(3);
  expect(g.stages.some((s) => (s.meta.next ?? []).length > 0)).toBe(true);
  const ops = g.stages.map((s) => harness.packsOf(s.recipe));
  expect(ops[0]).toEqual([]); // stage 1: core operations only
  expect(ops[1]).toEqual([FIXTURE_PACK]); // stage 2: an operation of a pack that is not Relix
  expect(g.stages[2]?.result?.kind).toBe("value"); // stage 3 ends on a list
});

describe.each(keys)("the guide %s", (name) => {
  const item = (): Item => load().find((i) => key(i) === name) as Item;

  test("every stage's pipeline runs to the result.json it has, and the view fits it", async () => {
    expect(await resultProblems(item().g)).toEqual([]);
  });

  test("the operations exist, belong to core, the pack or what it requires, and are deterministic; packs is the derived list", () => {
    const { g, roots } = item();
    expect(operationProblems(g, envOf(g, roots))).toEqual([]);
  });

  test("next links go to later stages or to guides of the pack, and every stage is reachable", () => {
    const { g, roots } = item();
    expect(nextProblems(g, envOf(g, roots))).toEqual([]);
    expect(reachabilityProblems(g)).toEqual([]);
    // Every guide that is named resolves (the listing half of "no guide is unreachable").
    for (const slug of guideRefs(g)) expect(listPackGuides(roots, g.pack)).toContain(slug);
  });

  test("the prose is trusted markup without scripts, styles, handlers, links or forms, and every number in it is shown", () => {
    const { g } = item();
    expect(proseProblems(g.prose)).toEqual([]);
    expect(numberProblems(g)).toEqual([]);
  });

  test("the inputs are small and not named .log", () => {
    expect(item().g.stages.flatMap(inputProblems)).toEqual([]);
  });

  test("the page is what the template, the files and the runs give, and its links open the stages", async () => {
    const { g, roots } = item();
    expect(await pageProblems(g, roots)).toEqual([]);
  });

  test("the page has one h1, its canonical link, the note about the link, a section for each stage and no script of its own", () => {
    const { g } = item();
    const html = g.pageHtml as string;
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    expect(
      [...html.matchAll(/<link\b([^>]*)>/g)].some(
        (m) =>
          /\brel="canonical"/.test(m[1] as string) &&
          (m[1] as string).includes(
            `href="https://forge.darkcollective.com${guidePath(g.pack, g.slug)}"`,
          ),
      ),
    ).toBe(true);
    expect(html).toMatch(/<meta\s+name="description"\s+content="[^"]+"/);
    expect(html.match(/in the clear/g)).toHaveLength(g.stages.length);
    expect(html).toContain('<main id="main"');
    expect(html).toContain('class="skip-link"');
    expect([...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0])).toEqual([
      '<script type="module" src="/pages/shared/theme.ts">',
    ]);
    expect(html).not.toMatch(/<style|\sstyle\s*=|\son[a-z]+\s*=|javascript:/i);
    for (const s of g.stages) {
      expect(html, `stage ${s.n}: its section`).toContain(`id="stage-${s.n}"`);
      expect(html, `stage ${s.n}: its outline link`).toMatch(
        new RegExp(`<a\\s+href="#stage-${s.n}"`),
      );
    }
    // Every link inside the page lands on a section of it or on a guide of the pack.
    for (const m of html.matchAll(/<a\b[^>]*\bhref="(#[^"]+|\/packs\/[^"]*)"/g)) {
      const href = m[1] as string;
      if (href.startsWith("#")) expect(html, href).toContain(`id="${href.slice(1)}"`);
    }
  });

  test("every operation of every stage links to its reference page", () => {
    const { g } = item();
    for (const s of g.stages) {
      const env = harness.pageEnv(harness.packsOf(s.recipe));
      const html = g.pageHtml as string;
      for (const op of usedOps(s.recipe, env, name)) {
        expect(html, `stage ${s.n}: ${op.qname}`).toContain(
          `href="/ops/${slugSegment(op.vocab)}/${slugSegment(op.name)}/"`,
        );
      }
    }
  });

  test("a stage that needs no pack is linked against the core catalogue alone", async () => {
    const { g } = item();
    for (const s of g.stages) {
      if (harness.packsOf(s.recipe).length > 0) continue;
      expect(harness.catalogueFor([])).toBe(harness.core);
      expect(
        await fragmentDiffers(
          linksOf(g.pageHtml)[s.n - 1] as string,
          stageSources(s),
          harness.core,
        ),
      ).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// The tree
// ---------------------------------------------------------------------------------------------

describe("the guides of the packs, across the tree", () => {
  test.each(SETS.map((r, i) => [i === 0 ? "the packs" : "the fixture", r] as const))(
    "%s: every generated directory has its source, and nothing is orphaned",
    (_, roots) => {
      expect(generatedOrphans(roots)).toEqual([]);
    },
  );

  test.each(SETS.map((r, i) => [i === 0 ? "the packs" : "the fixture", r] as const))(
    "%s: slugs are unique in a pack and each guide has a Vite entry",
    (_, roots) => {
      const { entries } = generatedPageEntries(roots);
      for (const { g } of load().filter((i) => i.roots === roots)) {
        expect(entries[`packs/${g.pack}/guides/${g.slug}`], `${g.pack}/${g.slug}`).toBeDefined();
      }
      for (const p of readPacks(roots)) {
        const slugs = listPackGuides(roots, p.id);
        expect(new Set(slugs).size).toBe(slugs.length);
      }
    },
  );

  test("the build's page inputs hold an entry for every guide of the packs of this checkout", () => {
    const wanted = packGuides(CONTENT_ROOTS).map((g) => `packs/${g.pack}/guides/${g.slug}`);
    const have = Object.keys(pageInputs).filter((k) => /^packs\/[^/]+\/guides\//.test(k));
    expect(have.sort()).toEqual(wanted.sort());
    for (const k of have) expect(pageInputs[k]).toBe(`./pages/${k}/index.html`);
  });

  test("the refresh never writes a file of a pack", () => {
    expect(sourcesDigest()).toBe(digestBefore);
    expect(() =>
      writeGenerated(`${guideDir(FIXTURE)}/stage-1/result.json`, "{}", SOURCE_DIRS),
    ).toThrow(/never writes into a pack/);
    expect(() =>
      writeGenerated(
        `${CONTENT_ROOTS.packsDir}/cryptanalysis/guides/x/index.html`,
        "",
        SOURCE_DIRS,
      ),
    ).toThrow(/never writes into a pack/);
    // The generated directories are where it may write.
    const copy = copyFixture();
    writeGenerated(`${outDirOf(copy)}/index.html`, "x", [copy.packsDir]);
    expect(readFileSync(`${outDirOf(copy)}/index.html`, "utf8")).toBe("x");
  });
});

const PACK_TEMPLATE = `<!doctype html><html><head>${HEAD_MARKER}</head><body>${BODY_MARKER}</body></html>`;

/**
 * The content of a pack for its page, from what exists before a build: its manifest, its guides and examples, and a catalogue
 * with no operations (the operations of a pack come from its build output, which this test does not read).
 */
function packContentOf(roots: ContentRoots, id: string): PackContent {
  const manifest = JSON.parse(
    readFileSync(join(roots.packsDir, id, "manifest.json"), "utf8"),
  ) as unknown;
  return {
    facts: packFacts(manifest),
    catalogue: {
      format: 1,
      version: "x",
      vocabs: [],
      ops: [],
    } as unknown as PackContent["catalogue"],
    help: { catalogue: "x", ops: [] } as unknown as PackContent["help"],
    guides: listPackGuides(roots, id).map((s) => readPackGuide(roots, id, s)),
    examples: listPackExamples(roots, id).map((s) => readPackExample(roots, id, s)),
  };
}

describe("the pack pages (check 5 of UI.md section 8.4, WP G2)", () => {
  const packs = readPacks(CONTENT_ROOTS)
    .filter((p) => p.channel === "stable")
    .map((p) => packContentOf(CONTENT_ROOTS, p.id));
  const pages = new Map(buildPackPages(PACK_TEMPLATE, packs).map((p) => [p.path, p.html] as const));

  test("there is a page for every stable pack and the index, and an internal pack has none", () => {
    expect([...pages.keys()]).toEqual([
      "/packs/",
      ...readPacks(CONTENT_ROOTS)
        .filter((p) => p.channel === "stable")
        .map((p) => `/packs/${p.id}/`),
    ]);
  });

  test("the page of each pack links to every guide and every example of the pack, and the index to every pack", () => {
    for (const p of packs) {
      const html = pages.get(`/packs/${p.facts.id}/`) ?? "";
      for (const g of packGuides(CONTENT_ROOTS).filter((g) => g.pack === p.facts.id)) {
        expect(html, `${g.pack}/${g.slug}`).toContain(`href="${guidePath(g.pack, g.slug)}"`);
      }
      for (const e of p.examples) expect(html).toContain(`href="${examplePath(e)}"`);
      expect(pages.get("/packs/")).toContain(`href="/packs/${p.facts.id}/"`);
    }
  });

  test("the page of the fixture pack links to its guide and its example", () => {
    const fixture = packContentOf(FIXTURE, FIXTURE_PACK);
    const html = renderPackPage(fixture, [fixture]).body.toString();
    expect(html).toContain(`href="${guidePath(FIXTURE_PACK, FIXTURE_GUIDE)}"`);
    for (const e of fixture.examples) expect(html).toContain(`href="${examplePath(e)}"`);
    expect(fixture.guides.length).toBeGreaterThan(0);
    expect(fixture.examples.length).toBeGreaterThan(0);
  });

  test("the sitemap lines of the build: every guide and every pack example, the index and each pack", () => {
    const paths = new Set(packSitemapPaths(packs));
    for (const g of packGuides(CONTENT_ROOTS))
      expect(paths.has(guidePath(g.pack, g.slug))).toBe(true);
    for (const p of packs) {
      expect(paths.has(`/packs/${p.facts.id}/`)).toBe(true);
      for (const e of p.examples) expect(paths.has(examplePath(e))).toBe(true);
    }
    expect(paths.has("/packs/")).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// Hostile and stale fixtures: each check must fail on the damage it is for
// ---------------------------------------------------------------------------------------------

describe("hostile and stale fixtures", () => {
  test("a stale result.json is found", async () => {
    const roots = copyFixture();
    expect(await resultProblems(readFixture(roots))).toEqual([]);
    edit(`${outDirOf(roots)}/stage-2/result.json`, (t) => t.replace(/[0-9]/, "9"));
    expect(await resultProblems(readFixture(roots))).toEqual([
      expect.stringMatching(/stage 2: result.json is stale/),
    ]);
    rmSync(`${outDirOf(roots)}/stage-1/result.json`);
    expect((await resultProblems(readFixture(roots))).join("\n")).toMatch(
      /stage 1: result.json is stale/,
    );
  });

  test("a result view that does not fit the result is found", async () => {
    const roots = copyFixture();
    edit(`${guideDir(roots)}/guide.json`, (t) => t.replace('"view": "text"', '"view": "hex"'));
    expect((await resultProblems(readFixture(roots))).join("\n")).toMatch(/no hex view/);
    edit(`${guideDir(roots)}/guide.json`, (t) => t.replace('"view": "hex"', '"view": "table"'));
    expect((await resultProblems(readFixture(roots))).join("\n")).toMatch(
      /is a bytes, so result.view cannot be table/,
    );
  });

  test("a stale page and a stale link are found", async () => {
    const roots = copyFixture();
    expect(await pageProblems(readFixture(roots), roots)).toEqual([]);
    edit(`${outDirOf(roots)}/index.html`, (t) => t.replace("Stage 1", "Stage one"));
    expect((await pageProblems(readFixture(roots), roots)).join("\n")).toMatch(
      /index.html is stale/,
    );
    // The pipeline changes, the committed page does not.
    const roots2 = copyFixture();
    edit(`${guideDir(roots2)}/stage-1/recipe.json`, (t) =>
      t.replace('"normalise": true', '"normalise": false'),
    );
    const problems = (await pageProblems(readFixture(roots2), roots2)).join("\n");
    expect(problems).toMatch(/stage 1: the pipeline in the link is not the pipeline/);
  });

  test("an operation that is not in the catalogue is found", () => {
    const g = withStage(fixture(), 1, {
      recipe: { forge: 1, steps: [{ kind: "op", op: "nosuch:op", params: {} }] },
    });
    expect(operationProblems(g, fixtureEnv()).join("\n")).toMatch(
      /stage 1: the pipeline uses nosuch:op, which is not in the catalogue/,
    );
  });

  test("an operation of a pack outside the closure is found", () => {
    const g = fixture();
    const allowed = fixtureEnv().allowedPacks;
    const [other, pack] = [...harness.opPack].find(([, p]) => !allowed.has(p)) as [string, string];
    const bad = withStage(g, 1, {
      recipe: { forge: 1, steps: [{ kind: "op", op: other, params: {} }] },
    });
    const problems = operationProblems(bad, fixtureEnv()).join("\n");
    expect(problems).toContain(`${other} belongs to the ${pack} pack`);
    expect(problems).toMatch(/packs is \["cryptanalysis"\] but the pipelines need/);
  });

  test("a wrong derived packs is found, and so is a guide that uses nothing of its own pack", () => {
    const g = fixture();
    const env = fixtureEnv();
    expect(derivePacks(g, env.opPack)).toEqual([FIXTURE_PACK]);
    expect(operationProblems({ ...g, meta: { ...g.meta, packs: [] } }, env).join("\n")).toMatch(
      /packs is \[\] but the pipelines need \["cryptanalysis"\]/,
    );
    expect(
      operationProblems({ ...g, meta: { ...g.meta, packs: [FIXTURE_PACK, "binfmt"] } }, env).join(
        "\n",
      ),
    ).toMatch(/packs is/);
    // A guide filed under a pack whose operations it does not use.
    expect(operationProblems({ ...g, pack: "binfmt" }, env).join("\n")).toMatch(
      /uses no operation of its own pack, binfmt/,
    );
  });

  test("an operation with the effect +random or +time is found", () => {
    const g = fixture();
    const env = fixtureEnv();
    const opEffects = new Map(env.opEffects).set("subsolve:score", ["+random"]);
    expect(operationProblems(g, { ...env, opEffects }).join("\n")).toMatch(
      /subsolve:score has the effects \+random/,
    );
    const time = new Map(env.opEffects).set("analysis:index-of-coincidence", ["+time"]);
    expect(operationProblems(g, { ...env, opEffects: time }).join("\n")).toMatch(/\+time/);
  });

  test("a next to a missing stage, to an earlier stage, to itself, to a missing guide or to nonsense is found", () => {
    const g = fixture();
    const env = fixtureEnv();
    const bad = (to: string): string =>
      nextProblems(withNext(g, 3, [{ when: "Then", to }]), env).join("\n");
    expect(bad("stage-4")).toMatch(/stage 3: next stage-4 is a stage that does not exist/);
    expect(bad("stage-0")).toMatch(/does not exist/);
    expect(bad("stage-1")).toMatch(/not a later stage: a guide never loops/);
    expect(bad("stage-3")).toMatch(/not a later stage/);
    expect(bad("guide:missing")).toMatch(/not a guide of the cryptanalysis pack/);
    expect(bad(`guide:${FIXTURE_GUIDE}`)).toMatch(/is this guide/);
    expect(bad("elsewhere")).toMatch(/must be stage-M or guide:<slug>/);
    // A guide of the pack resolves.
    const other = { ...env, guides: new Set([...env.guides, "another-guide"]) };
    expect(
      nextProblems(withNext(g, 3, [{ when: "Then", to: "guide:another-guide" }]), other),
    ).toEqual([]);
    expect(guideRefs(withNext(g, 3, [{ when: "Then", to: "guide:another-guide" }]))).toEqual([
      "another-guide",
    ]);
  });

  test("a stage that no path reaches is found", () => {
    const g = fixture();
    expect(reachabilityProblems(g)).toEqual([]);
    expect(reachabilityProblems(withNext(g, 1, [])).join("\n")).toMatch(
      /stage 2 cannot be reached from stage 1/,
    );
    // An implicit continuation reaches it.
    const noNext = withStage(g, 1, {
      meta: { ...(g.stages[0] as StageFiles).meta, next: undefined },
    });
    expect(reachabilityProblems(noNext)).toEqual([]);
  });

  test("a script, a handler, a style, a link or a form in prose.html is found", () => {
    const g = fixture();
    for (const bad of [
      "<script>alert(1)</script>",
      '<p onclick="x()">a</p>',
      '<p style="color:red">a</p>',
      "<style>p{}</style>",
      '<a href="https://example.com/">x</a>',
      '<a href="javascript:void(0)">x</a>',
      '<link rel="stylesheet" href="/x.css">',
      '<form action="/x"><input></form>',
      '<img src="/x.png" alt="">',
      "<iframe src=/x></iframe>",
    ]) {
      expect(proseProblems(withProse(g, "stage-1:read", bad).prose).join("\n"), bad).toMatch(
        /stage-1:read holds/,
      );
    }
    expect(proseProblems(g.prose)).toEqual([]);
    expect(proseProblems({ ...g.prose, "stage-1:read": "  " }).join("\n")).toMatch(/is empty/);
  });

  test("a missing, unknown or doubled prose section, or text before the first marker, is found", () => {
    const roots = copyFixture();
    const file = `${guideDir(roots)}/prose.html`;
    const original = readFileSync(file, "utf8");
    edit(file, (t) => t.replace("<!--prose:stage-2:read-->", "<!--prose:stage-2:readd-->"));
    expect(() => readFixture(roots)).toThrow(/unknown section "stage-2:readd"/);
    writeFileSync(
      file,
      original.replace(/<!--prose:stage-2:read-->[\s\S]*?(?=<!--prose:stage-2:decide-->)/, ""),
    );
    expect(() => readFixture(roots)).toThrow(/no <!--prose:stage-2:read--> section/);
    writeFileSync(file, `${original}\n<!--prose:intro-->\n<p>again</p>\n`);
    expect(() => readFixture(roots)).toThrow(/section "intro" twice/);
    writeFileSync(file, `<p>before</p>\n${original}`);
    expect(() => readFixture(roots)).toThrow(/text before the first/);
    // The names are a-z, 0-9, - and :.
    expect(() => parseProse("x", "<!--prose:Stage-1-->\n<p>a</p>", ["Stage-1"], "guides")).toThrow(
      /text before the first/,
    );
  });

  test("an input over 4 KiB or named .log is found", () => {
    const g = fixture();
    const big = withStage(g, 1, { input: new Uint8Array(4097).fill(65) });
    expect(inputProblems(big.stages[0] as StageFiles).join("\n")).toMatch(
      /stage 1: sample.txt is 4097 bytes, over 4096/,
    );
    const s = g.stages[0] as StageFiles;
    const log = {
      ...s,
      meta: { ...s.meta, input: { ...(s.meta.input as object), file: "sample.log" } },
    } as StageFiles;
    expect(inputProblems(log).join("\n")).toMatch(
      /sample.log: a .log file is dropped by .gitignore/,
    );
    expect(
      inputProblems(withStage(g, 1, { input: new Uint8Array(4096) }).stages[0] as StageFiles),
    ).toEqual([]);
  });

  test("a link over 8,000 characters is found", () => {
    const s = fixture().stages[0] as StageFiles;
    expect(linkProblems(s, "a".repeat(8001)).join("\n")).toMatch(
      /the link is 8001 characters, over 8000/,
    );
    expect(linkProblems(s, "a".repeat(8000))).toEqual([]);
  });

  test("a number that no result, parameter or input size shows is found, and a single digit is not", () => {
    const g = fixture();
    const first = numberProblems(withProse(g, "stage-1:read", "<p>The value is 12.5 and 77.</p>"));
    expect(first.join("\n")).toMatch(
      /stage 1 read: the number 12.5 is not in what the stage shows/,
    );
    expect(first.join("\n")).toMatch(/the number 77 is not/);
    expect(numberProblems(withProse(g, "stage-1:read", "<p>Step 3 of 9.</p>"))).toEqual([]);
    // A number the result shows is fine: the length of the input, and the value of the result itself.
    const s = g.stages[0] as StageFiles;
    const shown = (s.result?.kind === "bytes" ? s.result.text : "") as string;
    const length = (s.input as Uint8Array).length;
    expect(
      numberProblems(withProse(g, "stage-1:read", `<p>It is ${shown}, in ${length} bytes.</p>`)),
    ).toEqual([]);
    expect(numberProblems(withNext(g, 1, [{ when: "At 4242", to: "stage-2" }])).join("\n")).toMatch(
      /stage 1 next: the number 4242/,
    );
  });

  test("a table cell on the page is drawn as the grid of the app draws it", () => {
    expect(resultCell("")).toBe(escapeText('""'));
    expect(resultCell(null)).toBe("null");
    expect(resultCell("a\u200Bb")).toBe("a\\u200Bb");
    expect(resultCell("x\u202Ey\ufeff")).toBe("x\\u202Ey\\uFEFF");
    expect(resultCell("plain text")).toBe("plain text");
    expect(resultCell(7)).toBe("7");
    const html = resultMarkup(
      { kind: "table", columns: [{ name: "c" }], rows: [[""], ["a\u200Bb"], [null]] },
      "table",
      "cap",
    );
    expect(html).toContain(`<td>${escapeText('""')}</td>`);
    expect(html).toContain("<td>a\\u200Bb</td>");
    expect(html).not.toContain("\u200B");
  });

  test("a number that is part of a name or label is not a figure", () => {
    const labels = [
      "UTF-16 and UTF-8",
      "SHA-256, AES-128-CBC and SM4, B64, x86 and x86-64",
      "see UTS #39 and UAX #15",
      "the code point U+200B, U+0041 and U+1F600",
      "ISO 7064, ISO/IEC 7064:2003 and RFC 4648",
      "the polynomial x^8 + x^4 + x^3 + x + 1 and 2^16",
      "Unicode 16.0.0",
    ];
    for (const t of labels) expect(unshownNumbers(t, new Set()), t).toEqual([]);
    expect(unshownNumbers(`Both ${labels.join(", ")} are fine.`, new Set())).toEqual([]);
    // A label does not hide a real figure beside it.
    expect(numbersIn("UTF-16 gives 4242 and ISO 7064 gives 0.046")).toEqual(["4242", "0.046"]);
  });

  test("a real quoted figure is still a figure, and must be shown", () => {
    expect(numbersIn("the largest count is 7, then 12 and 0.046")).toEqual(["7", "12", "0.046"]);
    expect(unshownNumbers("the largest count is 71 and 0.046", new Set([71]))).toEqual(["0.046"]);
    expect(unshownNumbers("the largest count is 71", new Set([71]))).toEqual([]);
    const g = fixture();
    const first = numberProblems(
      withProse(
        g,
        "stage-1:read",
        "<p>UTF-16 and U+200B and ISO 7064 and UTS #39, but 9876 is not.</p>",
      ),
    );
    expect(first).toHaveLength(1);
    expect(first.join("\n")).toMatch(/the number 9876 is not/);
  });

  test("the checks together find a damaged guide, and none for the intact one", () => {
    const g = fixture();
    expect(guideProblems(g, fixtureEnv())).toEqual([]);
    expect(guideProblems(withNext(g, 1, []), fixtureEnv()).length).toBeGreaterThan(0);
  });

  test("a stage numbering with a gap, a pipeline outside the stage, an unknown key or too many stages is found", () => {
    const roots = copyFixture();
    cpSync(`${guideDir(roots)}/stage-2`, `${guideDir(roots)}/stage-4`, { recursive: true });
    expect(() => readFixture(roots)).toThrow(/numbered from 1 with no gap/);
    rmSync(`${guideDir(roots)}/stage-4`, { recursive: true });
    rmSync(`${guideDir(roots)}/stage-2`, { recursive: true });
    expect(() => readFixture(roots)).toThrow(/numbered from 1 with no gap/);

    const meta = JSON.parse(readFileSync(`${guideDir(FIXTURE)}/guide.json`, "utf8")) as {
      stages: { pipeline: string }[];
    };
    const parse = (m: unknown): unknown => parseGuideMeta("x", m);
    expect(() => parse({ ...meta, extra: 1 })).toThrow(/unknown key "extra"/);
    const escape = { ...meta, stages: [{ ...meta.stages[0], pipeline: "../stage-1/recipe.json" }] };
    expect(() => parse(escape)).toThrow(/pipeline must be "stage-1\/recipe.json"/);
    const many = { ...meta, stages: Array.from({ length: 11 }, () => meta.stages[0]) };
    expect(() => parse(many)).toThrow(/one to 10 stages/);
    const none = { ...meta, stages: [] };
    expect(() => parse(none)).toThrow(/one to 10 stages/);
  });

  test("an orphan generated directory, a stage beyond the guide and a generated pack that is not in the build are found", () => {
    const roots = copyFixture();
    expect(generatedOrphans(roots)).toEqual([]);
    mkdirSync(`${roots.generatedDir}/${FIXTURE_PACK}/guides/gone/stage-1`, { recursive: true });
    mkdirSync(`${roots.generatedDir}/${FIXTURE_PACK}/examples/gone`, { recursive: true });
    mkdirSync(`${outDirOf(roots)}/stage-4`, { recursive: true });
    mkdirSync(`${roots.generatedDir}/ghost/guides/x`, { recursive: true });
    expect(generatedOrphans(roots).sort()).toEqual(
      [
        `ghost`,
        `${FIXTURE_PACK}/examples/gone`,
        `${FIXTURE_PACK}/guides/gone`,
        `${FIXTURE_PACK}/guides/${FIXTURE_GUIDE}/stage-4`,
      ].sort(),
    );
    // The build skips the pack that is not in it, with a warning, and the page of a missing source is not an entry.
    writeFileSync(`${roots.generatedDir}/ghost/guides/x/index.html`, "");
    const { entries, warnings } = generatedPageEntries(roots);
    expect(warnings).toEqual([expect.stringMatching(/pages\/packs\/ghost is skipped/)]);
    expect(Object.keys(entries).some((k) => k.includes("ghost"))).toBe(false);
    expect(entries[`packs/${FIXTURE_PACK}/guides/${FIXTURE_GUIDE}`]).toBeDefined();
  });

  test("a record or a list is a value result with the app's own text, and what the pane cannot show is refused", async () => {
    const record = {
      kind: "record",
      total: 3,
      entries: [
        { key: "gram", value: { kind: "str", text: "ABC" } },
        { key: "distance", value: { kind: "int", text: "30" } },
        { key: "factors", value: { kind: "list", total: 1, items: [{ kind: "num", value: 2.5 }] } },
      ],
    };
    const expected = '{\n  "gram": "ABC"\n  "distance": 30\n  "factors": [\n    2.5\n  ]\n}';
    expect(toResult("g", record).result).toEqual({ kind: "value", text: expected });
    expect(outputText(record as unknown as OutputValue)).toBe(expected);
    expect(toResult("g", { kind: "list", total: 0, items: [] }).result).toEqual({
      kind: "value",
      text: "[]",
    });
    // What the pane has no text for is refused.
    for (const kind of ["other"]) {
      expect(() => toResult("g stage 1", { kind })).toThrow(/ends on a other/);
    }
    expect(() => toResult("g", { kind: "ext", extKind: "thing", text: "not json" })).toThrow(
      /kind thing/,
    );
    expect(toResult("g", { kind: "num", value: 1.5 }).result).toEqual({
      kind: "bytes",
      hex: Buffer.from("1.5").toString("hex"),
      text: "1.5",
    });
    // A real run of a pack operation that gives a record, and the stale file that a change would leave.
    const done = await harness.runPipeline("kasiski", {
      recipe: { forge: 1, steps: [{ kind: "op", op: "keylength:kasiski", params: {} }] },
      input: new TextEncoder().encode("ABCDEFABCDEFXYZABCDEF"),
      tabs: [],
    });
    expect(done.result.kind).toBe("value");
    expect(done.scalar).toBe(false);
    expect((done.result as { text: string }).text).toMatch(/^\{\n {2}"repeats": \[/);
  });

  test("a stale value result is found, and a value is shown as text only", async () => {
    const roots = copyFixture();
    const g = readFixture(roots);
    const stage = g.stages.find((s) => s.result?.kind === "value") as StageFiles;
    expect(stage).toBeDefined();
    expect(await resultProblems(g)).toEqual([]);
    edit(`${stage.outDir}/result.json`, (t) => t.replace(/\[\\n/, "[ \\n"));
    expect((await resultProblems(readFixture(roots))).join("\n")).toMatch(
      new RegExp(`stage ${stage.n}: result.json is stale`),
    );
    edit(`${guideDir(roots)}/guide.json`, (t) => t.replace(/"view": "text"/g, '"view": "hex"'));
    expect((await resultProblems(readFixture(roots))).join("\n")).toMatch(/cannot be hex/);
  });

  test("a number that a value result shows can be quoted in the prose", () => {
    const g = fixture();
    const stage = g.stages.find((s) => s.result?.kind === "value") as StageFiles;
    const text = (stage.result as { text: string }).text;
    const shown = [...text.matchAll(/\b\d\d+\b/g)][0]?.[0];
    expect(shown, "the value result has a number of two digits").toBeDefined();
    const quoted = withProse(g, `stage-${stage.n}:read`, `<p>The value ${shown} is shown.</p>`);
    expect(numberProblems(quoted)).toEqual([]);
    expect(
      numberProblems(
        withProse(g, `stage-${stage.n}:read`, "<p>The value 98765 is shown.</p>"),
      ).join("\n"),
    ).toMatch(/98765/);
  });
});

describe("the steps listed on a guide page", () => {
  const fork = {
    forge: 1,
    steps: [
      {
        kind: "fork",
        split: { value: "0a", enc: "hex" },
        join: { value: "0a", enc: "hex" },
        steps: [
          {
            kind: "if",
            test: { kind: "op", op: "regex:test", params: { pattern: "^T" } },
            then: [{ kind: "op", op: "text:lower" }],
            else: [{ kind: "op", op: "text:upper" }],
          },
        ],
      },
      { kind: "op", op: "text:lower" },
    ],
  };

  test("has one item for each card: the test of an if is told in the item of the if", () => {
    const html = stepsMarkup(fork);
    expect(html.match(/<li>/g)).toHaveLength(5);
    expect(html).toContain("<code>if</code> when <code>regex:test</code> with");
    // The test is no item of its own: regex:test appears once.
    expect(html.match(/regex:test/g)).toHaveLength(1);
    expect(
      stepsMarkup({ steps: [{ kind: "if", test: { kind: "regex", pattern: "^o" }, then: [] }] }),
    ).toContain("when the data matches <code>^o</code>");
  });
});
