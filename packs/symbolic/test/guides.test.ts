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
 * The Guides of the symbolic pack are kept true. The pipelines and inputs are the guides' own files; what is written here is
 * what the guides claim: the output of every stage, what the prose quotes of it, and the errors and
 * other results that the prose tells the reader to provoke. A new stage or guide fails until it is listed here.
 * The reader and runner below are those of the math and qty packs, with the tabs of a stage added: a pack's `rootDir` keeps its tests from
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
  readonly tabs: readonly Tab[];
}

interface Tab {
  readonly name: string;
  readonly text: string;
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
    stages: {
      input: { file: string };
      tabs?: { name: string; file: string }[];
      pipeline: string;
    }[];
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
      tabs: (s.tabs ?? []).map((t) => ({ name: t.name, text: read(`stage-${i + 1}/${t.file}`) })),
    })),
    prose,
  };
}

interface GuideRunner {
  /** The output text of a one-step or longer pipeline over the input, or `CODE: message`. */
  run(recipe: Recipe, input: string, tabs?: readonly Tab[]): Promise<string>;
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
    async run(recipe, input, tabs = []) {
      const r = await baker.bake(recipe, new TextEncoder().encode(input), {
        trust: "trusted",
        inputs: tabs.map((t) => ({ name: t.name, bytes: new TextEncoder().encode(t.text) })),
      });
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

const guide = readGuide("symbolic", "tidy-an-expression");
const stage = (n: number): Stage => guide.stages[n - 1] as Stage;

let r: GuideRunner;
beforeAll(async () => {
  r = await guideRunner({
    math: () => import("@forge/pack-math/worker"),
    qty: () => import("@forge/pack-qty/worker"),
    symbolic: () => import("../src/worker.js"),
  });
}, 60_000);
afterAll(async () => {
  await r.dispose();
});

/** The exact output of each stage, and the words of its "read" text that quote it (none: only the result pane shows it). */
const STAGES: readonly (readonly [output: string, quoted: readonly string[]])[] = [
  ["1+2*x", ["2*x"]],
  ["2+x+x^2+2*x", ["2*x"]],
  ["2+x^2+3*x", ["3*x"]],
  ["19/2", ["19/2"]],
  ["asin(-x)-sin(x)", ["-sin(x)", "asin(-x)"]],
  ["0.0+2.633915793849633*i", []],
];

describe("the guide tidy-an-expression runs as written", () => {
  test("every guide and every stage of it is covered here", () => {
    expect(guideSlugs("symbolic")).toEqual(["tidy-an-expression", "write-your-own-function"]);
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

  test("stage 3 starts from the answer of stage 2", () => {
    expect(stage(3).input.trim()).toBe(STAGES[1]?.[0]);
  });

  test("a missing * is refused in the words of stage 1", async () => {
    const message = "implicit multiplication is not accepted: write * between the factors";
    expect(await r.run(stage(1).recipe, "2x+1")).toBe(`E_COERCE: ${message}`);
    const said = guide.prose["stage-1:decide"];
    for (const words of ["2x+1", "E_COERCE", message]) expect(said).toContain(words);
  });

  test("simplifying alone leaves the brackets", async () => {
    expect(await r.run(stage(3).recipe, stage(2).input)).toBe("(1+x)*(2+x)");
  });

  test("a letter with no value and a square root stay; approximate gives a decimal", async () => {
    expect(await r.run(withParams(stage(4), { bindings: "x=3" }), stage(4).input)).toBe("9+y");
    expect(await r.run(stage(4).recipe, "sqrt(2)")).toBe("sqrt(2)");
    expect(await r.run(stage(6).recipe, "sqrt(2)")).toBe("1.4142135623730951");
  });

  test("with x = 1/2 the sum of stage 6 is zero", async () => {
    const out = await r.run(withParams(stage(6), { bindings: "x=1/2" }), stage(6).input);
    expect(out).toBe("0.0");
    const said = guide.prose["stage-6:decide"];
    for (const words of ["x=1/2", out]) expect(said).toContain(words);
  });
});

describe("the guide write-your-own-function runs as written", () => {
  const own = readGuide("symbolic", "write-your-own-function");
  const at = (n: number): Stage => own.stages[n - 1] as Stage;
  const OWN: readonly (readonly [output: string, quoted: readonly string[]])[] = [
    ["10", ["10"]],
    ["1+(1+a)^2", ["1+a"]],
    ["2.23606797749979", []],
    ["192", ["192"]],
    ["21+a^2", ["1+a^2", "21+a^2"]],
  ];

  test("every stage of it is covered here", () => {
    expect(own.folders).toEqual(OWN.map((_, i) => `stage-${i + 1}`));
    expect(own.stages).toHaveLength(OWN.length);
  });

  test.each(OWN.map(([out, quoted], i) => [i + 1, out, quoted] as const))(
    "stage %i",
    async (n, out, quoted) => {
      const { recipe, input, tabs } = at(n);
      expect(await r.run(recipe, input, tabs)).toBe(out);
      for (const words of quoted) expect(own.prose[`stage-${n}:read`]).toContain(words);
    },
  );

  test("the other calls and the value for a that the text offers work", async () => {
    expect(await r.run(at(1).recipe, "F(1/2)")).toBe("5/4");
    expect(await r.run(at(1).recipe, "F(3)+F(4)")).toBe("27");
    expect(own.prose["stage-1:decide"]).toContain("F(1/2)");
    expect(own.prose["stage-1:decide"]).toContain("F(3)+F(4)");
    const bindings = "F(x)=x^2+1, a=2";
    expect(await r.run(withParams(at(2), { bindings }), at(2).input)).toBe("10");
    expect(own.prose["stage-2:decide"]).toContain(bindings);
  });

  test("the exact distance, and the error for a missing value, are as stage 3 says", async () => {
    const said = own.prose["stage-3:decide"];
    const exact: Recipe = {
      forge: 1,
      steps: at(3).recipe.steps.map((s) => ({ ...s, op: "algebra:eval" })),
    };
    expect(await r.run(exact, at(3).input)).toBe("sqrt(5)");
    const message = "D takes 2 arguments, got 1";
    expect(await r.run(at(3).recipe, "D(1)")).toBe(`E_COERCE: ${message}`);
    for (const words of ["sqrt(5)", "D(1)", "E_COERCE", message]) expect(said).toContain(words);
  });

  test("a function that calls itself is an error", async () => {
    const bindings = "F(x)=F(x-1)";
    expect(await r.run(withParams(at(1), { bindings }), "F(3)")).toMatch(/^E_/);
    expect(own.prose["stage-4:decide"]).toContain(bindings);
  });
});
