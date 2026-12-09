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
// The guard over the real help document (WP 6.13a): every example in the built help.json must work
// through Try it. For each one the recipe and input are built by `planTryIt`, the function the dialog
// calls, and then
//   (a) `validateRecipe` against the real catalogue reports no issue at all, and
//   (b) baking it gives the example's `expect`.
// (b) reuses `runOpVectors` of @forge/worker, the runner of the op test vectors, so there is no second
// comparer: a thin baker wrapper swaps in the Try it recipe and input for the one-step recipe the runner
// builds. The runner bakes "trusted": the in-process baker cannot terminate a running bake, which the
// app's Web Worker host can, and regex steps are refused "untrusted" without such a host (E_UNSAFE_HOST).
// The recipes are validated, and the ops are the same, so this is the same code path as in the app.
//
// Layering: web already depends on ops, recipe and worker, so a test in apps/web/src/ops imports all
// of them with no new dependency. It lives here, next to the code it guards, and runs in `npm test`.
// One baker is initialised once for all examples (about 2.5 s). Measured with 77 examples: a typical
// bake is about 4 ms, the whole test about 7 s, of which about 3 s is the key-derivation ops themselves
// (argon2 about 0.7 s each, scrypt and bcrypt about 0.1 s). At about 1,500 examples that is roughly
// 2.5 s + 1,500 x 4 ms + the slow KDFs, so 10 to 20 s; the timeout is 240 s like the vector test.
// The data is the build output (`npm run build` first), like the other tests that read dist/.
import { readFileSync } from "node:fs";
import { createPackLoader } from "@forge/packs";
import type { WorkerPackEntry } from "@forge/packs";
import { assembleRuntime, buildCatalogue } from "@forge/ops";
import { createNodeProvider, loadBundleNode } from "@forge/ops/node";
import type { Catalogue, HelpDoc } from "@forge/ops";
import { validateRecipe } from "@forge/recipe";
import { createBakerCore, createInProcessBaker, runOpVectors } from "@forge/worker";
import type { Baker, OpTestVector } from "@forge/worker";
import { describe, expect, test } from "vitest";
import { planTryIt } from "./try-it.js";
import type { TryItPlan } from "./try-it.js";

const read = <T>(name: string): T =>
  JSON.parse(
    readFileSync(new URL(`../../../../packages/ops/dist/${name}`, import.meta.url), "utf8"),
  ) as T;
const catalogue = read<Catalogue>("catalogue.json");
const help = read<HelpDoc>("help.json");

interface Case {
  readonly label: string;
  readonly qname: string;
  readonly plan: Extract<TryItPlan, { ok: true }>;
  readonly expect: OpTestVector["expect"];
  /** The example's setup, so the runner expects an error at the op's own step (RECIPES-1.2.md section 10.3). */
  readonly setup: OpTestVector["setup"];
}

const cases: Case[] = [];
const unreadable: string[] = [];
for (const op of help.ops) {
  for (const ex of op.examples) {
    const label = `${op.qname}: ${ex.title}`;
    const plan = planTryIt(op.qname, ex);
    if (plan.ok)
      cases.push({
        label,
        qname: op.qname,
        plan,
        expect: ex.expect as OpTestVector["expect"],
        setup: ex.setup as OpTestVector["setup"],
      });
    else unreadable.push(`${label}: ${plan.message}`);
  }
}

describe("every help example works through Try it", () => {
  test("the document has examples, and every input can be read", () => {
    expect(cases.length).toBeGreaterThan(0);
    expect(unreadable).toEqual([]);
  });

  test("every Try it pipeline validates against the real catalogue", () => {
    const failing: string[] = [];
    for (const c of cases) {
      const issues = validateRecipe(c.plan.recipe, catalogue).issues;
      if (issues.length > 0) {
        failing.push(`${c.label}: ${issues.map((i) => `${i.path} ${i.message}`).join("; ")}`);
      }
    }
    expect(failing).toEqual([]);
  });

  test(
    "every Try it pipeline runs to the example's expected result",
    { timeout: 240_000 },
    async () => {
      const real = createInProcessBaker({ loadBundle: loadBundleNode });
      await real.init({ vocabs: "all" });
      await expectTryItResults(real, catalogue, cases);
      await real.dispose();
    },
  );
});

/**
 * Bakes the recipe that Try it builds for each case (not the one the vector runner builds from the vector) and compares the
 * result with the example's expected value. The comparer is the runner's own: a thin baker wrapper swaps in the Try it recipe and
 * input, so what is compared is what Try it would put in the app.
 */
async function expectTryItResults(
  real: Baker,
  cat: Catalogue,
  list: readonly Case[],
): Promise<void> {
  let next = 0;
  const baker: Baker = {
    ...real,
    bake: (_recipe, _input, options) => {
      const c = list[next++];
      if (c === undefined) throw new Error("more runs than examples");
      return real.bake(c.plan.recipe, c.plan.bytes, options);
    },
  };
  const vectors: OpTestVector[] = list.map((c) => ({
    name: c.label,
    op: c.qname,
    params: {},
    input: { value: "", enc: "utf8" },
    ...(c.setup === undefined ? {} : { setup: c.setup }),
    expect: c.expect,
  }));
  const report = await runOpVectors({ baker, catalogue: cat, files: { "help.json": vectors } });
  expect(report.failures.map((f) => f.message)).toEqual([]);
  expect(report.passed).toBe(list.length);
}

// The examples of a pack's help fragment (the Relix words carry `setup`, `finish` and lanes): the same two checks, over a
// bundle with the pack loaded, as the app builds it.
describe("every pack help example works through Try it", () => {
  const root = new URL("../../../../packs/relix/", import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL("manifest.json", root), "utf8")) as {
    conversions?: WorkerPackEntry["conversions"];
  };
  const entry: WorkerPackEntry = {
    requires: [],
    vocabularies: ["relix"],
    kinds: ["relation", "relix-expr"],
    effects: [],
    conversions: manifest.conversions ?? [],
    load: () => import("@forge/pack-relix/worker") as never,
  };
  const loader = createPackLoader({
    core: createNodeProvider(new URL("../../../../packages/ops", import.meta.url).pathname),
    packs: { relix: entry },
  });

  test(
    "every example validates, and its pipeline runs to the expected value",
    { timeout: 300_000 },
    async () => {
      // The pack's help fragment is built here, by the generator `npm run packs:gen` runs, so that this test does not depend on
      // that script having run (CI runs the tests before the build). It writes nothing: `generate` returns the texts.
      const { generate } =
        (await import("../../../../packages/packs/dist/gen/generate.js")) as typeof import("../../../../packages/packs/src/gen/generate.js");
      const repoRoot = new URL("../../../../", import.meta.url).pathname.replace(/\/$/, "");
      const generated = await generate({ repoRoot, corePinsRoot: `${repoRoot}/packages/ops` });
      expect(generated.problems).toEqual([]);
      const fragment = generated.fragments.find((f) => f.id === "relix");
      if (fragment === undefined) throw new Error("the generator made no fragment for relix");
      const packHelp = JSON.parse(fragment.help) as HelpDoc;
      const bundle = await loader.loadBundle("all", ["relix"]);
      const cat = buildCatalogue(assembleRuntime(bundle), { warn: () => undefined });
      const list: Case[] = [];
      const bad: string[] = [];
      for (const op of packHelp.ops) {
        for (const ex of op.examples) {
          const label = `${op.qname}: ${ex.title}`;
          const plan = planTryIt(op.qname, ex);
          if (!plan.ok) {
            bad.push(`${label}: ${plan.message}`);
            continue;
          }
          const issues = validateRecipe(plan.recipe, cat).issues;
          if (issues.length > 0) {
            bad.push(`${label}: ${issues.map((i) => `${i.path} ${i.message}`).join("; ")}`);
            continue;
          }
          list.push({
            label,
            qname: op.qname,
            plan,
            expect: ex.expect as OpTestVector["expect"],
            setup: ex.setup as OpTestVector["setup"],
          });
        }
      }
      expect(bad).toEqual([]);
      expect(list.length).toBeGreaterThan(0);
      const baker = createBakerCore({ packLoader: loader });
      await baker.init({ packs: ["relix"] });
      await expectTryItResults(baker, cat, list);
      await baker.dispose();
    },
  );
});

// Line endings (WP 6.16). Try it used to put the input through the editor's text conversion, which turns
// CR LF and a lone CR into LF, so an example whose input has CR LF line breaks baked a different input from
// the vector's. The guard above could not tell, because it only compared with the example's own `expect`
// and the old examples did not depend on the line ending.
describe("Try it keeps the line endings of an example input", () => {
  const bytesOf = (value: string, enc: string) => {
    const plan = planTryIt("text:upper", { params: {}, input: { value, enc } } as never);
    if (!plan.ok) throw new Error(plan.message);
    return plan;
  };

  test("utf8 and latin1 text keep CR LF, a lone CR and LF byte for byte", () => {
    const text = "a\r\nb\rc\nd\r\n";
    const want = [0x61, 13, 10, 0x62, 13, 0x63, 10, 0x64, 13, 10];
    expect([...bytesOf(text, "utf8").bytes]).toEqual(want);
    expect([...bytesOf(text, "latin1").bytes]).toEqual(want);
  });

  test("the input tab is told the line ending the text uses", () => {
    expect(bytesOf("a\r\nb\r\n", "utf8").eol).toBe("crlf");
    expect(bytesOf("a\rb\r", "utf8").eol).toBe("cr");
    expect(bytesOf("a\nb\n", "utf8").eol).toBe("lf");
    expect(bytesOf("no breaks", "utf8").eol).toBe("lf");
    expect(bytesOf("0d0a", "hex").eol).toBe("lf");
  });

  test(
    "every csv vector input with CR LF runs to the vector's own expected result",
    { timeout: 120_000 },
    async () => {
      const file = JSON.parse(
        readFileSync(
          new URL("../../../../packages/ops/vocab/csv.test.json", import.meta.url),
          "utf8",
        ),
      ) as (OpTestVector & { params: Record<string, unknown> })[];
      // includes "Quoted cells keep commas and line breaks": a quoted cell with CR LF inside it
      const withCrlf = file.filter(
        (v) =>
          !("checks" in v) &&
          v.op === "csv:to-json" &&
          "value" in v.input &&
          v.input.value.includes("\r\n"),
      );
      expect(withCrlf.length).toBeGreaterThan(5);
      const plans = withCrlf.map((v) => {
        const plan = planTryIt(v.op, v as never);
        if (!plan.ok) throw new Error(plan.message);
        expect(plan.bytes.includes(13)).toBe(true);
        return plan;
      });
      const real = createInProcessBaker({ loadBundle: loadBundleNode });
      await real.init({ vocabs: "all" });
      let next = 0;
      const baker: Baker = {
        ...real,
        bake: (_recipe, _input, options) => {
          const plan = plans[next++];
          if (plan === undefined) throw new Error("more runs than vectors");
          return real.bake(plan.recipe, plan.bytes, options);
        },
      };
      const report = await runOpVectors({
        baker,
        catalogue,
        files: { "csv.json": withCrlf.map((v) => ({ ...v, params: {} })) as OpTestVector[] },
      });
      await real.dispose();
      expect(report.failures.map((f) => f.message)).toEqual([]);
      expect(report.passed).toBe(withCrlf.length);
    },
  );
});
