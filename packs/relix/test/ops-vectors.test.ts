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
 * Work package R11: the operator vectors of RELIX.md section 12.3.
 *
 *  - `vocab/relix-ops.test.json` is generated from the reference corpus (`test/conformance/ops-vectors.ts`); this test
 *    regenerates it and fails when the committed file differs. To write it: `RELIX_UPDATE_VECTORS=1 npx vitest run
 *    packs/relix/test/ops-vectors.test.ts`.
 *  - `vocab/relix.test.json` holds the hand-written vectors (sources, terminals, and the bounds, nulls, empty inputs and errors
 *    of the operators).
 *  - Together they run through the real pack loader and baker core, and every operator row except `optimize` has a vector.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import type { PackManifest, WorkerPackEntry } from "@forge/packs";
import { assembleRuntime, buildCatalogue } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import { createBakerCore, runOpVectors } from "@forge/worker";
import type { OpTestVector } from "@forge/worker";
import prettier from "prettier";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { loadEngine, resetEngineForTests } from "../src/engine.js";
import { loadInputs } from "../gen/generate.mjs";
import { generateOpVectors } from "./conformance/ops-vectors.js";
import type { CorpusExample } from "./conformance/ops-vectors.js";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url));
const manifest = JSON.parse(readFileSync(`${root}/manifest.json`, "utf8")) as PackManifest;
const GENERATED = `${root}/vocab/relix-ops.test.json`;
const HAND = `${root}/vocab/relix.test.json`;

const entry: WorkerPackEntry = {
  requires: [],
  vocabularies: ["relix"],
  kinds: ["relation", "relix-expr"],
  effects: [],
  conversions: manifest.conversions ?? [],
  load: () => import("../src/worker.js"),
};

const reference = JSON.parse(readFileSync(`${root}/gen/relix-reference.json`, "utf8")) as {
  pages: Record<string, { sections: { name: string; text: string }[] }>;
};
const corpus = JSON.parse(
  readFileSync(`${root}/test/corpus/reference-corpus.json`, "utf8"),
) as CorpusExample[];

describe("the operator vectors of RELIX.md section 12.3", () => {
  let baker: ReturnType<typeof createBakerCore>;
  const loader = createPackLoader({ core: createNodeProvider(coreRoot), packs: { relix: entry } });
  beforeAll(async () => {
    baker = createBakerCore({ packLoader: loader });
    await baker.init({ packs: ["relix"] });
  }, 120_000);
  afterAll(async () => {
    await baker?.dispose();
    resetEngineForTests();
  });

  async function generated(): Promise<ReturnType<typeof generateOpVectors>> {
    const engine = await loadEngine();
    const pages: Record<string, readonly string[]> = {};
    for (const row of loadInputs().rows) pages[row.word] = row.docKeys;
    const names: Record<string, string> = {};
    for (const [key, page] of Object.entries(reference.pages))
      names[key] = page.sections.find((x) => x.name === "Name")?.text ?? "";
    return generateOpVectors(corpus, engine, pages, names);
  }

  test("the committed generated vectors are what the generator writes now", async () => {
    const { vectors } = await generated();
    const file = GENERATED;
    const config = (await prettier.resolveConfig(file)) ?? {};
    const text = await prettier.format(`${JSON.stringify(vectors, null, 2)}\n`, {
      ...config,
      parser: "json",
    });
    if (process.env["RELIX_UPDATE_VECTORS"] === "1") writeFileSync(file, text);
    expect(readFileSync(file, "utf8") === text, "relix-ops.test.json is stale").toBe(true);
  }, 120_000);

  test("every vector passes and every operator row except optimize has one", async () => {
    const vectors = [
      ...(JSON.parse(readFileSync(GENERATED, "utf8")) as OpTestVector[]),
      ...(JSON.parse(readFileSync(HAND, "utf8")) as OpTestVector[]),
    ];
    const bundle = await loader.loadBundle("all", ["relix"]);
    const catalogue = buildCatalogue(assembleRuntime(bundle), {
      onlyVocabs: ["relix"],
      warn: () => undefined,
    });
    const report = await runOpVectors({
      baker,
      catalogue,
      files: {
        "relix-ops.test.json": JSON.parse(readFileSync(GENERATED, "utf8")) as OpTestVector[],
        "relix.test.json": JSON.parse(readFileSync(HAND, "utf8")) as OpTestVector[],
      },
    });
    expect(report.failures).toEqual([]);
    expect(report.passed).toBe(report.total);

    const counts = new Map<string, number>();
    for (const v of vectors) counts.set(v.op, (counts.get(v.op) ?? 0) + 1);
    const rows = loadInputs().rows;
    const missing = rows
      .filter((r) => r.word !== "optimize")
      .filter((r) => (counts.get(`relix:${r.word}`) ?? 0) === 0)
      .map((r) => r.word);
    expect(missing, "operator rows without a vector").toEqual([]);
    console.log(
      `relix operator vectors: ${vectors.length} (${report.total} run); per word: ${rows
        .map((r) => `${r.word}=${counts.get(`relix:${r.word}`) ?? 0}`)
        .join(" ")}`,
    );
  }, 300_000);

  test("help examples: at least two for each word that can show them, at most three, titles distinct", () => {
    const vectors = [
      ...(JSON.parse(readFileSync(GENERATED, "utf8")) as OpTestVector[]),
      ...(JSON.parse(readFileSync(HAND, "utf8")) as OpTestVector[]),
    ];
    const titles = new Map<string, string[]>();
    for (const v of vectors) {
      const example = (v as { example?: { title: string } }).example;
      if (example !== undefined) titles.set(v.op, [...(titles.get(v.op) ?? []), example.title]);
    }
    for (const [op, list] of titles) {
      expect(list.length, `${op} has more than 3 examples`).toBeLessThanOrEqual(3);
      expect(new Set(list).size, `${op} repeats an example title`).toBe(list.length);
    }
    // Not in the browser (optimize), not usable as a step of its own (recur), `pivot`, whose result the engine reports with no
    // named columns (a second example would show nothing either), and `input`, whose examples would need named input tabs,
    // which Try it does not create (the guard of apps/web/src/ops/try-it.guard.test.ts refuses them).
    const exempt = new Set(["optimize", "recur", "pivot", "input"]);
    const few = loadInputs()
      .rows.filter((r) => !exempt.has(r.word))
      .filter((r) => (titles.get(`relix:${r.word}`)?.length ?? 0) < 2)
      .map((r) => r.word);
    expect(few, "words with fewer than two help examples").toEqual([]);
  });

  test("the generator reports what it leaves out, and why", async () => {
    const { skipped } = await generated();
    const reasons = new Map<string, number>();
    for (const s of skipped) reasons.set(s.reason, (reasons.get(s.reason) ?? 0) + 1);
    console.log(
      `generated vectors left out: ${skipped.length}\n${[...reasons]
        .sort((a, b) => b[1] - a[1])
        .map(([r, n]) => `  ${n} x ${r}`)
        .join("\n")}`,
    );
    expect(skipped.every((s) => s.reason.length > 0)).toBe(true);
    if (process.env["RELIX_SHOW_SKIPPED"] !== undefined) {
      for (const s of skipped)
        if (new RegExp(process.env["RELIX_SHOW_SKIPPED"]).test(s.id))
          console.log(`${s.id}: ${s.reason}`);
    }
  }, 120_000);
});
