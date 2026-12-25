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
 * The Guide of the math pack (guides/solve-a-linear-system) is kept true. The pipelines and inputs are the guide's own files; what
 * is written here is what the guide claims: the output of every stage, what the prose quotes of it, and the errors and
 * other results that the prose tells the reader to provoke. A new stage or guide fails until it is listed here.
 * The reader and runner below are the same in the math, qty and symbolic packs: a pack's `rootDir` keeps its tests from
 * importing another pack's files.
 */
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import type { PackManifest, WorkerPackEntry } from "@forge/packs";
import { createNodeProvider } from "@forge/ops/node";
import { createBakerCore } from "@forge/worker";
import type { Baker } from "@forge/worker";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const packsDir = fileURLToPath(new URL("../../", import.meta.url));
const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url));

interface Recipe {
  readonly forge: number;
  readonly steps: readonly {
    readonly kind: string;
    readonly op: string;
    readonly params?: Readonly<Record<string, string>>;
  }[];
}

interface Stage {
  readonly recipe: Recipe;
  readonly input: string;
}

interface Guide {
  /** The `stage-N` directories on disk, in order. */
  readonly folders: readonly string[];
  readonly stages: readonly Stage[];
  /** The sections of prose.html by name, as the reader sees them: no tags, entities decoded, white space collapsed. */
  readonly prose: Readonly<Record<string, string>>;
}

const ENTITIES: Readonly<Record<string, string>> = { lt: "<", gt: ">", quot: '"', amp: "&" };

const visible = (html: string): string =>
  html
    .replace(/<[^>]*>/g, "")
    .replace(/&(#\d+|[a-z]+);/g, (all, name: string) =>
      name.startsWith("#") ? String.fromCodePoint(Number(name.slice(1))) : (ENTITIES[name] ?? all),
    )
    .replace(/\s+/g, " ")
    .trim();

/** The slugs of the guides of a pack. */
const guideSlugs = (pack: string): string[] => readdirSync(`${packsDir}${pack}/guides`);

function readGuide(pack: string, slug: string): Guide {
  const dir = `${packsDir}${pack}/guides/${slug}`;
  const read = (file: string): string => readFileSync(`${dir}/${file}`, "utf8");
  const meta = JSON.parse(read("guide.json")) as {
    stages: { input: { file: string }; pipeline: string }[];
  };
  const parts = read("prose.html").split(/<!--prose:([^>]*?)-->/);
  const prose: Record<string, string> = {};
  for (let i = 1; i < parts.length; i += 2) prose[parts[i] as string] = visible(parts[i + 1] ?? "");
  return {
    folders: readdirSync(dir)
      .filter((name) => name.startsWith("stage-"))
      .sort(),
    stages: meta.stages.map((s, i) => ({
      recipe: JSON.parse(read(s.pipeline)) as Recipe,
      input: read(`stage-${i + 1}/${s.input.file}`),
    })),
    prose,
  };
}

interface GuideRunner {
  /** The output text of a one-step or longer pipeline over the input, or `CODE: message`. */
  run(recipe: Recipe, input: string): Promise<string>;
  dispose(): Promise<void>;
}

/** `load` gives the worker entry of each pack, what a pack requires before the pack. */
async function guideRunner(
  load: Readonly<Record<string, WorkerPackEntry["load"]>>,
): Promise<GuideRunner> {
  const packs: Record<string, WorkerPackEntry> = {};
  for (const [id, entry] of Object.entries(load)) {
    const m = JSON.parse(readFileSync(`${packsDir}${id}/manifest.json`, "utf8")) as PackManifest;
    packs[id] = {
      requires: m.requires.packs ?? [],
      vocabularies: m.vocabularies.map((v) => v.name),
      kinds: (m.kinds ?? []).map((k) => k.name),
      effects: [],
      ...(m.conversions === undefined ? {} : { conversions: m.conversions }),
      load: entry,
    };
  }
  const baker: Baker = createBakerCore({
    packLoader: createPackLoader({ core: createNodeProvider(coreRoot), packs }),
  });
  await baker.init({ packs: Object.keys(packs) });
  return {
    async run(recipe, input) {
      const r = await baker.bake(recipe, new TextEncoder().encode(input), { trust: "trusted" });
      if (!r.ok) return `${r.error.code}: ${r.error.message}`;
      return "text" in r.output ? String(r.output.text) : `unexpected ${r.output.kind}`;
    },
    dispose: () => baker.dispose(),
  };
}

/** The stage's pipeline with some settings of its only step changed, as a reader does in the app. */
const withParams = (stage: Stage, params: Record<string, string>): Recipe => ({
  ...stage.recipe,
  steps: stage.recipe.steps.map((s) => ({ ...s, params: { ...s.params, ...params } })),
});

// ---- the guide ----

const guide = readGuide("math", "solve-a-linear-system");
const stage = (n: number): Stage => guide.stages[n - 1] as Stage;

let r: GuideRunner;
beforeAll(async () => {
  r = await guideRunner({
    math: () => import("../src/worker.js"),
  });
}, 60_000);
afterAll(async () => {
  await r.dispose();
});

/** The exact output of each stage, and the words of its "read" text that quote it (none: only the result pane shows it). */
const STAGES: readonly (readonly [output: string, quoted: readonly string[]])[] = [
  ["[5/3 2/3]", ["5/3", "2/3"]],
  ["[1.6666666666666667 0.6666666666666666]", []],
  ["[1.6666666666666672 0.6666666666666662]", []],
  ["[4 3]", ["4 and 3"]],
];

describe("the guide runs as written", () => {
  test("every guide and every stage of it is covered here", () => {
    expect(guideSlugs("math")).toEqual(["solve-a-linear-system"]);
    const folders = STAGES.map((_, i) => `stage-${i + 1}`);
    expect(guide.folders).toEqual(folders);
    expect(guide.stages).toHaveLength(STAGES.length);
  });

  test.each(STAGES.map(([out, quoted], i) => [i + 1, out, quoted] as const))(
    "stage %i",
    async (n, out, quoted) => {
      expect(await r.run(stage(n).recipe, stage(n).input)).toBe(out);
      for (const words of quoted) expect(guide.prose[`stage-${n}:read`]).toContain(words);
    },
  );

  test("stage 2 starts from the answer of stage 1", () => {
    expect(stage(2).input.trim()).toBe(STAGES[0]?.[0]);
  });

  test("fractions in place of the decimals of stage 3 give the exact answer", async () => {
    const recipe = withParams(stage(3), { b: "[2/5, 3/10]" });
    expect(await r.run(recipe, "[[1/5, 1/10], [1/10, 1/5]]")).toBe(STAGES[0]?.[0]);
  });

  test.each([
    ["[3, 7]", "E_RANGE", "solve: the system has no solution (inconsistent)"],
    ["[3, 6]", "E_RANGE", "solve: the 2x2 matrix is singular"],
  ])("the first stage with a second row twice the first and b = %s", async (b, code, message) => {
    const out = await r.run(withParams(stage(1), { b }), "[[1, 2], [2, 4]]");
    expect(out).toBe(`${code}: ${message}`);
    const said = guide.prose["stage-4:decide"];
    for (const words of [b, code, message]) expect(said).toContain(words);
  });
});
