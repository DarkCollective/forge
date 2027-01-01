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
import { ext, extText, kindConformance } from "@forge/lang";
import type { Value } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import { assembleRuntime } from "./bundle.js";
import { labelKind, labelled, registerLabelKind } from "./label.js";
import type { Labelled } from "./label.js";
import { loadBundleNode } from "./sources-node.js";
import { loadValue, saveValue } from "./value-text.js";

let rt: ReturnType<typeof assembleRuntime>;
beforeAll(async () => {
  registerLabelKind();
  rt = assembleRuntime(await loadBundleNode("all"));
});

const run = async (source: string): Promise<unknown> => {
  const r = await rt.run(source);
  if (!r.ok) return `${r.error.code} ${r.error.message}`;
  return r.stack.map((v) => (v.tag === "ext" ? extText(v.kind, v.v) : v.v));
};
const payload = (value: Value, name: string) =>
  (labelled(value, name) as Extract<Value, { tag: "ext" }>).v as Labelled;

describe("a label on a value", () => {
  test.each<[string, unknown]>([
    ['12.5 "speed" label:label', ["speed: 12.5"]],
    ['"Ann" "name" label:label', ['name: "Ann"']],
    ['{ 1 2 } " both " label:label', ["both: { 1 2 }"]],
    ['1 "a" label:label "b" label:label', ["b: 1"]],
    ['12.5 "speed" label:label label:unlabel', [12.5]],
    ["7 label:unlabel", [7]],
    // arithmetic, comparison and words that take a typed value use the value
    ['6 "a" label:label 7 "b" label:label *', [42]],
    ['2 3 "b" label:label -', [-1]],
    ['3 "a" label:label 4 <', [true]],
    ['9.0 "a" label:label sqrt', [3]],
    ['{ 1 2 } "a" label:label len', [2]],
    ['"ab" "a" label:label upper', ["AB"]],
    ['5 "a" label:label int>str', ["5"]],
    ['1 "" label:label', "E_RANGE a label needs a text"],
    ['1 "a\\nb" label:label', "E_RANGE a label is one line of plain text"],
  ])("%s", async (source, want) => {
    expect(await run(source)).toEqual(want);
  });

  test("two labelled values are equal when both parts are", async () => {
    expect(await run('1 "a" label:label 1 "a" label:label =')).toEqual([true]);
    expect(await run('1 "a" label:label 1 "b" label:label =')).toEqual([false]);
  });

  test("it is stored and read back, and so is a blank", () => {
    for (const v of [
      labelled({ tag: "list", v: [{ tag: "num", v: -0.5 }] }, "x"),
      ext("null", Object.freeze({})),
    ]) {
      const data = saveValue(v, 1000);
      expect(data === undefined ? undefined : loadValue(data)).toEqual(v);
    }
    expect(loadValue('["label","",["int","1"]]')).toBeUndefined();
    expect(loadValue('["label","a",["nothing","1"]]')).toBeUndefined();
  });

  test("the kind keeps the contract of a kind", () => {
    kindConformance(labelKind, {
      small: payload({ tag: "int", v: 1 }, "a"),
      large: payload({ tag: "str", v: "x".repeat(10_000) }, "a"),
      other: payload({ tag: "int", v: 2 }, "a"),
    });
    expect(
      labelKind.toText(payload({ tag: "str", v: "x".repeat(500) }, "a"), 20).length,
    ).toBeLessThan(30);
  });
});
