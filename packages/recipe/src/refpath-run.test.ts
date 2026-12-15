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
/**
 * References with a path (format 1.3), end to end in Node: a pipeline compiled by `compileRecipe` is loaded on a
 * real runtime with the shipped vocabularies and run (CR314 to CR316), and the path checker is held against
 * `value:get` itself (CR317). The catalogue is built from the runtime, not read from a file.
 */
import { valueHelpers } from "@forge/lang";
import type { ForgeRuntime, RunResult } from "@forge/lang";
import { assembleRuntime, buildCatalogue } from "@forge/ops";
import { loadBundleNode } from "@forge/ops/node";
import { describe, expect, test } from "vitest";
import { compileRecipe } from "./compile.js";
import { parseRecipeText } from "./text.js";
import type { CatalogueView } from "./types.js";
import { checkValuePath } from "./valuepath.js";

const { bytes, str } = valueHelpers;
const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

const runtime: ForgeRuntime = assembleRuntime(await loadBundleNode("all"));
const catalogue = buildCatalogue(runtime) as unknown as CatalogueView;

const REGISTER = {
  kind: "register",
  name: "r",
  steps: [{ kind: "op", op: "value:from-json" }],
};
const INPUT = '{"key":"ZYXWVUTSRQPONMLKJIHGFEDCBA","n":3}';

function bake(steps: unknown[], input: string): { text: string; result: Promise<RunResult> } {
  const compiled = compileRecipe({ forge: 1, steps }, catalogue, { pins: "ignore" });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
  const rt = assembleRuntime(runtimeBundle);
  rt.setCurrentVocab("bake");
  rt.setCurrentVocab("user");
  rt.load(compiled.text, { unit: "recipe", scope: { current: "bake", using: [] } });
  return { text: compiled.text, result: rt.call("bake:main", [bytes(ascii(input))]) };
}
const runtimeBundle = await loadBundleNode("all");

const textOf = (r: RunResult): string => {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  const top = r.stack[r.stack.length - 1] as { v: unknown };
  return top.v instanceof Uint8Array ? new TextDecoder().decode(top.v) : (top.v as string);
};

describe("a reference with a path, baked (CR314 to CR316)", () => {
  test("CR314 a text field of a register into a str parameter, a number into an int parameter", async () => {
    const { text, result } = bake(
      [
        REGISTER,
        {
          kind: "op",
          op: "text:replace",
          params: { find: { ref: "r", path: "key" }, replacement: "!" },
        },
        { kind: "op", op: "classical:rot", params: { amount: { ref: "r", path: "n" } } },
      ],
      INPUT,
    );
    expect(text).toContain('$r "key" "error" "" value:get value:to-text');
    expect(text).toContain('$r "n" "error" "" value:get classical:rot');
    // `text:replace` turned the key into "!"; rot 3 shifts the letters of the field names: key -> nhb, n -> q.
    expect(textOf(await result)).toBe('{"nhb":"!","q":3}');
  });

  test("CR315 a number field into a str parameter becomes its text; a missing key is an error", async () => {
    const asText = bake(
      [
        REGISTER,
        {
          kind: "op",
          op: "text:replace",
          params: { find: "3", replacement: { ref: "r", path: "n" } },
        },
      ],
      INPUT,
    );
    expect(textOf(await asText.result)).toBe(INPUT);
    const missing = bake(
      [
        REGISTER,
        {
          kind: "op",
          op: "text:replace",
          params: { find: { ref: "r", path: "nope" }, replacement: "" },
        },
      ],
      INPUT,
    );
    const r = await missing.result;
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error.message).toContain('no key "nope" at $');
  });

  test("CR316 the canonical text of such a pipeline parses back to the same pipeline", () => {
    const { text } = bake(
      [
        REGISTER,
        {
          kind: "op",
          op: "text:replace",
          params: { find: { ref: "r", path: "key" }, replacement: "!" },
        },
        { kind: "op", op: "classical:rot", params: { amount: { ref: "r", path: "n" } } },
      ],
      INPUT,
    );
    const back = parseRecipeText(text, catalogue);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    const again = compileRecipe(back.recipe, catalogue, { pins: "ignore" });
    expect(again.ok && again.text).toBe(text);
  });
});

describe("the path checker agrees with value:get (CR317)", () => {
  const DOC = '{"a":{"b":[1,2]},"":1,"k":2}';
  const PATHS = [
    "",
    "$",
    "a.b[0]",
    "[-1]",
    "a b",
    "[01]",
    "[-]",
    '["a"]',
    '["a',
    '["a"x]',
    '["a\\q"]',
    '["\\ud800"]',
    '["\\u00e9"]',
    '["tab\there"]',
    '["a"]x',
    "$$",
    "a.",
    "1a",
    "a.1",
    "[1.5]",
    "[ 1]",
    "[2",
    "é",
    '["😀"]x',
  ];
  test.each(PATHS)("path %j", async (path) => {
    const r = await runtime.call("value:get", [str(DOC), str(path), str("error"), str("")]);
    const problem = checkValuePath(path);
    const malformed = !r.ok && r.error.message.startsWith("bad path at position ");
    expect(problem !== null).toBe(malformed);
    if (problem !== null && !r.ok) {
      expect(r.error.message).toBe(`bad path at position ${problem.pos}: ${problem.why}`);
    }
  });
});
