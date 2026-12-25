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
 * The Guide of the qty pack (guides/convert-units) is kept true. The pipelines and inputs are the guide's own files; what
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

const guide = readGuide("qty", "convert-units");
const stage = (n: number): Stage => guide.stages[n - 1] as Stage;

let r: GuideRunner;
beforeAll(async () => {
  r = await guideRunner({
    math: () => import("@forge/pack-math/worker"),
    qty: () => import("../src/worker.js"),
  });
}, 60_000);
afterAll(async () => {
  await r.dispose();
});

/** The exact output of each stage, and the words of its "read" text that quote it (none: only the result pane shows it). */
const STAGES: readonly (readonly [output: string, quoted: readonly string[]])[] = [
  ["250/9[m/s]", ["250/9[m/s]"]],
  ["27.77777777777778[m/s]", []],
  ["3/2[km]", ["3/2[km]"]],
  ["5/3[km/min]", []],
  ["100[km/h]", ["100 kilometres per hour"]],
];

describe("the guide runs as written", () => {
  test("every guide and every stage of it is covered here", () => {
    expect(guideSlugs("qty")).toEqual(["convert-units"]);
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

  test("stage 5 starts from the answer of stage 4", () => {
    expect(stage(5).input.trim()).toBe(STAGES[3]?.[0]);
  });

  test("adding a time to a distance is refused in the words of stage 3", async () => {
    const message = "+: the dimensions differ, length and time";
    const out = await r.run(withParams(stage(3), { b: "2[s]" }), stage(3).input);
    expect(out).toBe(`E_UNITS: ${message}`);
    const said = guide.prose["stage-3:decide"];
    for (const words of ["2[s]", "E_UNITS", message]) expect(said).toContain(words);
  });

  test("converting a distance to seconds is the same kind of error", async () => {
    expect(await r.run(withParams(stage(1), { to: "s" }), "1[km]")).toMatch(/^E_UNITS: /);
  });

  test("a number with no brackets is refused in the words of stage 5", async () => {
    const message = "unexpected character, a [ is expected";
    expect(await r.run(stage(5).recipe, "2 m")).toBe(`E_COERCE: ${message}`);
    const said = guide.prose["stage-5:decide"];
    for (const words of ["2 m", "E_COERCE", message]) expect(said).toContain(words);
  });

  test.each(["degC", "degF"])("%s converts, and is refused in a sum and a product", async (deg) => {
    expect(await r.run(withParams(stage(1), { to: "K" }), `20[${deg}]`)).toMatch(/\[K\]$/);
    for (const op of ["add", "mul"]) {
      const recipe = withParams(stage(3), { op, b: `5[${deg}]` });
      expect(await r.run(recipe, `20[${deg}]`)).toMatch(/^E_TYPE: /);
    }
  });
});
