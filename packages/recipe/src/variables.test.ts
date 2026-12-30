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
import Ajv2020 from "ajv/dist/2020";
import { expect, test } from "vitest";
import schema from "./recipe.schema.json";
import { compileRecipe } from "./compile.js";
import { canonicalRecipe, normaliseRecipe } from "./normalise.js";
import { isRegisterRef, isVariableRef, registerInfo, registersInScope } from "./registers.js";
import { decodeShare, encodeShare } from "./share.js";
import { parseRecipeText } from "./text.js";
import { opVocabs, variableUses } from "./uses.js";
import { validateRecipe } from "./validate.js";
import type { CatalogueView, Recipe } from "./types.js";
import { combined, op, recipeOf } from "../test/helpers.js";

// Format 1.5 (RECIPES.md Appendix F): a register step that keeps its value, and a parameter that reads a kept variable.

const catalogue: CatalogueView = {
  ...combined,
  ops: [
    ...combined.ops,
    op("var:recall", "any", "any", [{ name: "name", type: "str" }]),
    op("aes:decrypt", "bytes", "bytes", [
      { name: "key", type: "key" },
      { name: "iv", type: "toggle" },
    ]),
  ],
};

const upper = { kind: "op", op: "text:upper" };
const keep = (name: string, steps: unknown[] = [upper], extra = {}): object => ({
  kind: "register",
  name,
  keep: true,
  steps,
  ...extra,
});
const aes = (key: unknown, iv: unknown = { value: "00", enc: "hex" }): object => ({
  kind: "op",
  op: "aes:decrypt",
  params: { key, iv },
});

const accepts = new Ajv2020({ strict: true }).compile(schema);

/** The issues of the validator; the schema agrees on the shape, but for the names it cannot refuse. */
const issues = (r: Recipe, schemaKnows = true): string[] => {
  const found = validateRecipe(r, catalogue).issues;
  const shape = validateRecipe(r).issues.filter((i) => i.code !== "unknown-register");
  if (schemaKnows) expect(accepts(r)).toBe(shape.length === 0);
  return found.map((i) => `${i.code} ${i.path}`);
};

test("a kept variable is stored and read by name, and the text form reads back", () => {
  const recipe = recipeOf([
    { kind: "op", op: "var:recall", params: { name: "θ" } },
    keep("A", [upper], { note: "n", breakpoint: true }),
    keep("A"),
    aes({ var: "A" }, { var: "my-iv", path: "iv" }),
    { ...keep("off"), disabled: true },
    {
      kind: "fork",
      split: { value: ",", enc: "utf8" },
      join: { value: ",", enc: "utf8" },
      steps: [keep("B", [])],
    },
  ]);
  expect(issues(recipe)).toEqual([]);
  const compiled = compileRecipe(recipe, catalogue);
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
  expect(compiled.text).toContain('  "θ" var:recall\n');
  expect(compiled.text).toContain('  ] recipe:peek "A" var:sto\n');
  expect(compiled.text).toContain('"A" var:rcl "my-iv" var:rcl "iv" "error" "" value:get ');
  expect(compiled.text).toContain('  \\ ~ ] recipe:peek "off" var:sto\n');
  const back = parseRecipeText(compiled.text, catalogue);
  if (!back.ok) throw new Error(JSON.stringify(back.issues));
  expect(back.recipe).toEqual(canonicalRecipe(recipe, catalogue));
});

test("a name read back from the text is checked as one of the JSON is", () => {
  const text = (name: string): string =>
    `\\ forge-recipe 1\n: main ( bytes -- any )\n  [\n    text:upper\n  ] recipe:peek ${name} var:sto\n;\n`;
  expect(parseRecipeText(text('"A"'), catalogue).ok).toBe(true);
  for (const name of ['"a b"', '"pi"', '""']) {
    const r = parseRecipeText(text(name), catalogue);
    expect(r.ok).toBe(false);
    expect(r.issues[0]).toMatchObject({ code: "bad-value", path: "/steps/0/name" });
  }
});

test("a kept variable is not a register: it can be stored twice and read anywhere", () => {
  const recipe = recipeOf([
    aes({ var: "A" }),
    keep("A"),
    keep("A"),
    { kind: "register", name: "A", steps: [] },
    aes({ ref: "A" }, { var: "A" }),
  ]);
  expect(issues(recipe)).toEqual([]);
  expect(registerInfo(recipe, catalogue).map((r) => r.path)).toEqual(["/steps/3"]);
  expect(registersInScope(recipe, "/steps/3")).toEqual([]);
  expect(issues(recipeOf([keep("A"), aes({ ref: "A" })]))).toEqual([
    "unknown-register /steps/1/params/key/ref",
  ]);
});

test("what is not one is refused", () => {
  expect(issues(recipeOf([keep("pi")]), false)).toEqual(["bad-value /steps/0/name"]);
  expect(issues(recipeOf([keep("a b")]))).toEqual(["bad-value /steps/0/name"]);
  expect(issues(recipeOf([{ ...keep("A"), keep: false }]))).toEqual(["bad-value /steps/0/keep"]);
  // A register of the run may have the name of a number: pipelines of before have some.
  expect(issues(recipeOf([{ kind: "register", name: "i", steps: [] }]))).toEqual([]);
  expect(issues(recipeOf([aes({ var: "e" })]))).toEqual(["bad-value /steps/0/params/key/var"]);
  expect(issues(recipeOf([aes({ var: 5 })]))).toEqual(["type /steps/0/params/key/var"]);
  expect(issues(recipeOf([aes({ var: "A", ref: "B" })]))[0]).toMatch(/^unknown-field/);
  expect(issues(recipeOf([aes({ var: "A", path: "[" })]), false)).toEqual([
    "bad-value /steps/0/params/key/path",
  ]);
  const fork = { kind: "fork", split: { var: "A" }, join: { value: "", enc: "utf8" }, steps: [] };
  expect(issues(recipeOf([fork]))).toEqual(["bad-value /steps/0/split"]);
});

test("the references are told apart", () => {
  expect([isVariableRef({ var: "A" }), isVariableRef({ var: "A", path: "k" })]).toEqual([
    true,
    true,
  ]);
  for (const v of [{ ref: "A" }, { var: 1 }, { var: "A", x: 1 }, null, "A", ["var"]])
    expect(isVariableRef(v)).toBe(false);
  expect(isRegisterRef({ var: "A" })).toBe(false);
});

test("variableUses lists what the enabled steps read and store, in the order of a run", () => {
  const recipe = recipeOf([
    { kind: "op", op: "var:recall", params: { name: "A" } },
    keep("B", [{ kind: "op", op: "var:recall", params: { name: "C" } }, keep("D", [])]),
    aes({ var: "B" }),
    {
      kind: "if",
      test: { kind: "op", op: "text:contains", params: { x: { var: "E" } } },
      then: [keep("F")],
    },
    { ...aes({ var: "G" }), disabled: true },
    { kind: "op", op: "var:recall", params: { name: { ref: "r" } } },
  ]);
  expect(variableUses(recipe).map((u) => `${u.use} ${u.name} ${u.path}`)).toEqual([
    "read A /steps/0",
    "read C /steps/1/steps/0",
    "store D /steps/1/steps/1",
    "store B /steps/1",
    "read B /steps/2",
    "read E /steps/3/test",
    "store F /steps/3/then/0",
  ]);
  expect(opVocabs(recipeOf([keep("A", [])]))).toContain("var");
  expect(opVocabs(recipeOf([upper]))).not.toContain("var");
});

test("a share link carries both, and an empty path is dropped", async () => {
  const recipe = recipeOf([keep("A"), aes({ var: "A", path: "" })]);
  const encoded = await encodeShare({ recipe, input: new Uint8Array(0) }, { catalogue });
  if (!encoded.ok) throw new Error(encoded.error.message);
  expect(encoded.warnings.map((w) => w.code)).not.toContain("secret-in-url");
  const decoded = await decodeShare(`#${encoded.fragment}`);
  if (!decoded.ok) throw new Error(decoded.error.message);
  const steps = normaliseRecipe(decoded.recipe).steps as unknown as Record<string, unknown>[];
  expect(steps[0]).toMatchObject({ keep: true, name: "A" });
  expect(steps[1]).toMatchObject({ params: { key: { var: "A" } } });
});
