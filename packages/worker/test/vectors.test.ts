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

// The op test vectors of every vocabulary run through the in-process baker (RECIPES.md section 9.3).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadBundleNode } from "@forge/ops/node";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, test } from "vitest";
import { createInProcessBaker, runOpVectors } from "../src/index.js";
import type { OpTestVector } from "../src/index.js";
import { catalogue } from "./helpers.js";

const vocabDir = fileURLToPath(new URL("../../ops/vocab", import.meta.url).href);
const names = readdirSync(vocabDir)
  .filter((f) => f.endsWith(".test.json"))
  .sort();
const files: Record<string, OpTestVector[]> = {};
for (const name of names) {
  files[name] = JSON.parse(readFileSync(join(vocabDir, name), "utf8")) as OpTestVector[];
}
const schema = JSON.parse(readFileSync(join(vocabDir, "vectors.schema.json"), "utf8")) as object;
const ajv = new Ajv2020({ strict: true, allErrors: true });
ajv.addSchema(
  JSON.parse(readFileSync(join(vocabDir, "../../recipe/src/recipe.schema.json"), "utf8")) as object,
);
const validate = ajv.compile(schema);

describe("op test vectors", () => {
  test("the files are valid, and each belongs to an existing vocabulary", () => {
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      expect(validate(files[name]), `${name}: ${JSON.stringify(validate.errors)}`).toBe(true);
      const vocab = name.slice(0, -".test.json".length);
      expect(catalogue.vocabs, `${name} has no vocabulary`).toContain(vocab);
    }
  });

  test("every vector passes and every op is covered", { timeout: 240_000 }, async () => {
    const baker = createInProcessBaker({ loadBundle: loadBundleNode });
    const info = await baker.init({ vocabs: "all" });
    expect(info.catalogueVersion).toBe(catalogue.version);
    const report = await runOpVectors({ baker, catalogue, files });
    expect(report.failures.map((f) => f.message)).toEqual([]);
    expect(report.uncovered).toEqual([]);
    expect(report.passed).toBe(report.total);
    expect(report.total).toBeGreaterThan(50);
  });
});

// RECIPES-1.2.md section 10 on the real core ops: CR247 (setup and finish), CR248 (the path after a setup) and the
// `input:tab` half of CR265. The slot lanes and the Relix ops run on the stub baker in src/vectors.test.ts, because
// the core catalogue has no slot op.
describe("vectors with setup, finish and inputs on core ops (RECIPES-1.2.md section 10)", () => {
  const opStep = (op: string, params?: Record<string, unknown>) => ({
    kind: "op" as const,
    op,
    ...(params === undefined ? {} : { params }),
  });
  const utf8 = (value: string) => ({ value, enc: "utf8" as const });
  const fixtures: OpTestVector[] = [
    {
      name: "CR247: csv:parse, then table:to-json as the op, with a setup",
      ref: "hand-computed",
      op: "table:to-json",
      params: { indent: 0 },
      setup: [opStep("csv:parse")],
      input: utf8("a,b\n1,2\n"),
      expect: utf8('[{"a":1,"b":2}]'),
    },
    {
      name: "CR247: the op under test is csv:parse, with a finish",
      ref: "hand-computed",
      op: "csv:parse",
      params: {},
      finish: [opStep("table:to-json", { indent: 0 })],
      input: utf8("a,b\n1,2\n"),
      expect: utf8('[{"a":1,"b":2}]'),
    },
    {
      name: "CR265: input:tab then base64:decode in setup reads a Base64 tab and ignores the input",
      ref: "hand-computed: aWQsdG90YWwKMSw0MAo= is the Base64 of id,total\\n1,40\\n",
      op: "csv:parse",
      params: {},
      setup: [opStep("input:tab", { tab: "orders.b64" }), opStep("base64:decode")],
      inputs: [{ name: "orders.b64", value: "aWQsdG90YWwKMSw0MAo=", enc: "utf8" }],
      finish: [opStep("table:to-json", { indent: 0 })],
      input: utf8(""),
      expect: utf8('[{"id":1,"total":40}]'),
    },
    {
      name: "CR248: an error of the op under test is at the step after the setup",
      ref: "hand-computed",
      op: "base64:decode",
      params: {},
      setup: [opStep("text:upper")],
      input: utf8("!!!"),
      expect: { error: "E_COERCE" },
    },
  ];

  test("each fixture vector is valid and passes", async () => {
    for (const v of fixtures) expect(validate([v]), JSON.stringify(validate.errors)).toBe(true);
    const baker = createInProcessBaker({ loadBundle: loadBundleNode });
    await baker.init({ vocabs: "all" });
    const report = await runOpVectors({
      baker,
      catalogue,
      files: { "rw8.test.json": fixtures },
    });
    expect(report.failures.map((f) => f.message)).toEqual([]);
    expect(report.passed).toBe(fixtures.length);
    await baker.dispose();
  });
});

// RECIPES-1.2.md section 8.6: a pack's vectors are packs/<name>/vocab/*.test.json. The files are found by that
// convention and are valid under the same schema; the pack's own test (packs/<name>/test) loads its vocabularies and
// runs them, which is what puts the pack's ops in `uncovered`.
describe("pack vector discovery (RECIPES-1.2.md section 8.6)", () => {
  const packsDir = join(vocabDir, "../../../packs");
  const listOrEmpty = (dir: string): string[] => {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  };
  const found = listOrEmpty(packsDir)
    .sort()
    .flatMap((pack) =>
      listOrEmpty(join(packsDir, pack, "vocab"))
        .filter((f) => f.endsWith(".test.json"))
        .sort()
        .map((f) => ({ pack, file: f, path: join(packsDir, pack, "vocab", f) })),
    );

  test("the demo pack's vector file is found and valid", () => {
    expect(found.map((f) => `${f.pack}/${f.file}`)).toContain("demo/demo.test.json");
    for (const f of found) {
      const vectors = JSON.parse(readFileSync(f.path, "utf8")) as unknown;
      expect(validate(vectors), `${f.pack}/${f.file}: ${JSON.stringify(validate.errors)}`).toBe(
        true,
      );
    }
  });
});
