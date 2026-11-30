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
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, test } from "vitest";

// Structural check only: this test validates every vocabulary's vector file against
// vectors.schema.json. The vector runner (WP 2.5, packages/worker) runs the ops.
const here = dirname(fileURLToPath(import.meta.url));
const schema: unknown = JSON.parse(readFileSync(join(here, "vectors.schema.json"), "utf8"));
// setup, finish and lane steps are $refs to the opStep definition of the recipe schema (RECIPES-1.2.md section 10.3).
const recipeSchema: unknown = JSON.parse(
  readFileSync(join(here, "../../recipe/src/recipe.schema.json"), "utf8"),
);
const ajv = new Ajv2020({ strict: true, allErrors: true });
ajv.addSchema(recipeSchema as object);
const validate = ajv.compile(schema as object);
const vectorFiles = readdirSync(here)
  .filter((f) => f.endsWith(".test.json"))
  .sort();

const base = {
  op: "base64:encode",
  params: {},
  input: { value: "foobar", enc: "utf8" },
  expect: { value: "Zm9vYmFy", enc: "utf8" },
};

describe("the example key of a vector (LANGUAGE-0.2.md section 6)", () => {
  test("a file with an example validates, with and without a note", () => {
    expect(validate([{ ...base, example: { title: "Encode plain text" } }])).toBe(true);
    expect(validate([{ ...base, example: { title: "Encode", note: "Pads with =." } }])).toBe(true);
  });

  test("an example without a title, with an empty or long title, or with another key fails", () => {
    expect(validate([{ ...base, example: { note: "x" } }])).toBe(false);
    expect(validate([{ ...base, example: {} }])).toBe(false);
    expect(validate([{ ...base, example: { title: "" } }])).toBe(false);
    expect(validate([{ ...base, example: { title: "x".repeat(81) } }])).toBe(false);
    expect(validate([{ ...base, example: { title: "T", note: "x".repeat(401) } }])).toBe(false);
    expect(validate([{ ...base, example: { title: "T", other: 1 } }])).toBe(false);
    expect(validate([{ ...base, example: "T" }])).toBe(false);
  });
});

// RECIPES-1.2.md section 10.2 (RW8): setup, finish, inputs, the slot fields and the ref cap of 1000 characters.
describe("the fields of RECIPES-1.2.md section 10.2", () => {
  const opStep = (op: string, extra: object = {}) => ({ kind: "op", op, ...extra });
  const v12 = {
    op: "table:to-json",
    params: {},
    input: { value: "a\n1\n", enc: "utf8" },
    expect: { value: "[]", enc: "utf8" },
  };
  const ok = (extra: object) => validate([{ ...v12, ...extra }]);

  test("setup, finish, inputs and the lanes are accepted, with an example (CR247 to CR250, CR265)", () => {
    expect(ok({ setup: [opStep("csv:parse")], finish: [opStep("table:to-json")] })).toBe(true);
    expect(
      ok({
        op: "relix:theta-join",
        setup: [opStep("csv:parse")],
        pipe: "left",
        right: { steps: [opStep("relix:input", { params: { tab: "customers" } })] },
        inputs: [{ name: "customers", value: "id\n1\n", enc: "utf8" }],
        example: { title: "Join" },
      }),
    ).toBe(true);
    expect(ok({ base: { steps: [opStep("a:b")] }, step: { steps: [] } })).toBe(true);
    expect(ok({ left: { steps: [] }, right: { steps: [] } })).toBe(true);
  });

  test("pipe base takes a step lane and no base lane (RECIPES-1.2.md section 4.2, CR253)", () => {
    expect(ok({ pipe: "base", step: { steps: [opStep("a:b")] } })).toBe(true);
    expect(ok({ pipe: "base", step: { steps: [] } })).toBe(true);
    // The piped slot is absent; the other is required.
    expect(ok({ pipe: "base" })).toBe(false);
    expect(ok({ pipe: "base", base: { steps: [] }, step: { steps: [] } })).toBe(false);
    expect(ok({ pipe: "base", base: { steps: [] } })).toBe(false);
    // A base-and-step vector has no left or right lanes.
    expect(ok({ pipe: "base", step: { steps: [] }, left: { steps: [] } })).toBe(false);
    expect(ok({ pipe: "base", step: { steps: [] }, right: { steps: [] } })).toBe(false);
  });

  test("pipe left and pipe right need the other lane and not the piped one", () => {
    expect(ok({ pipe: "left" })).toBe(false);
    expect(ok({ pipe: "left", right: { steps: [] }, left: { steps: [] } })).toBe(false);
    expect(ok({ pipe: "right", left: { steps: [] } })).toBe(true);
    expect(ok({ pipe: "right", left: { steps: [] }, right: { steps: [] } })).toBe(false);
  });

  test("lanes without a pipe need both lanes of one family, and not both families", () => {
    expect(ok({ left: { steps: [] } })).toBe(false);
    expect(ok({ base: { steps: [] } })).toBe(false);
    expect(ok({ base: { steps: [] }, step: { steps: [] }, left: { steps: [] } })).toBe(false);
    expect(ok({ base: { steps: [] }, step: { steps: [] }, right: { steps: [] } })).toBe(false);
  });

  test("at most 8 steps in setup, finish and a lane, and 8 inputs", () => {
    const steps = (n: number) => Array.from({ length: n }, () => opStep("csv:parse"));
    expect(
      ok({ setup: steps(8), finish: steps(8), pipe: "left", right: { steps: steps(8) } }),
    ).toBe(true);
    expect(ok({ setup: steps(9) })).toBe(false);
    expect(ok({ finish: steps(9) })).toBe(false);
    expect(ok({ right: { steps: steps(9) } })).toBe(false);
    const tab = (i: number) => ({ name: `t${i}`, value: "", enc: "utf8" });
    expect(ok({ inputs: Array.from({ length: 8 }, (_, i) => tab(i)) })).toBe(true);
    expect(ok({ inputs: Array.from({ length: 9 }, (_, i) => tab(i)) })).toBe(false);
  });

  test("setup, finish and lane steps are op steps of the recipe schema", () => {
    expect(ok({ setup: [{ kind: "register", name: "q", steps: [] }] })).toBe(false);
    expect(ok({ setup: [opStep("csv:parse", { disabled: true })] })).toBe(false);
    expect(ok({ setup: [{ kind: "op" }] })).toBe(false);
    expect(ok({ setup: [{ kind: "fork" }] })).toBe(false);
    expect(ok({ left: { steps: [{ kind: "register", name: "q", steps: [] }] } })).toBe(false);
    expect(ok({ left: [opStep("csv:parse")] })).toBe(false);
    expect(ok({ left: { steps: [], other: 1 } })).toBe(false);
  });

  test("an input needs a name, a value and an encoding; pipe is left, right or base", () => {
    expect(ok({ inputs: [{ name: "", value: "", enc: "utf8" }] })).toBe(false);
    expect(ok({ inputs: [{ name: "t", value: "" }] })).toBe(false);
    expect(ok({ inputs: [{ name: "t", value: "", enc: "ascii" }] })).toBe(false);
    expect(ok({ inputs: [{ name: "t", value: "", enc: "utf8", extra: 1 }] })).toBe(false);
    expect(ok({ pipe: "both" })).toBe(false);
  });

  test("a vector ref may be 1000 characters (LANGUAGE-0.3 Q16), not 1001", () => {
    expect(ok({ ref: "x".repeat(1000) })).toBe(true);
    expect(ok({ ref: "x".repeat(1001) })).toBe(false);
  });
});

describe("operation test vector files", () => {
  test("at least one vector file exists", () => {
    expect(vectorFiles.length).toBeGreaterThan(0);
  });

  for (const file of vectorFiles) {
    const vocab = file.slice(0, -".test.json".length);

    test(`${file} validates against vectors.schema.json`, () => {
      const data: unknown = JSON.parse(readFileSync(join(here, file), "utf8"));
      const ok = validate(data);
      expect(validate.errors ?? []).toEqual([]);
      expect(ok).toBe(true);
    });

    test(`${file} has at most 3 examples per op, with distinct titles, each within 2048 characters`, () => {
      type Vector = {
        op: string;
        params: Record<string, unknown>;
        input: { value: string };
        expect: { value?: string };
        example?: { title: string };
      };
      const data = JSON.parse(readFileSync(join(here, file), "utf8")) as Vector[];
      const titles = new Map<string, string[]>();
      for (const v of data) {
        if (v.example === undefined) continue;
        titles.set(v.op, [...(titles.get(v.op) ?? []), v.example.title]);
        const values = [v.input.value, v.expect.value];
        for (const p of Object.values(v.params)) {
          if (typeof p === "object" && p !== null) values.push((p as { value?: string }).value);
        }
        for (const x of values) expect([...(x ?? "")].length).toBeLessThanOrEqual(2048);
      }
      for (const [op, list] of titles) {
        expect(list.length, `${op} has too many examples`).toBeLessThanOrEqual(3);
        expect(new Set(list).size, `${op} repeats an example title`).toBe(list.length);
      }
    });

    test(`${file} holds only vectors of the vocabulary "${vocab}"`, () => {
      const data = JSON.parse(readFileSync(join(here, file), "utf8")) as { op: string }[];
      const wrong = data.filter((v) => v.op.split(":")[0] !== vocab).map((v) => v.op);
      expect(wrong).toEqual([]);
    });
  }
});
