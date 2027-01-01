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
/* A user word that asks for values, as a step of a pipeline (UI.md section 5.7): its fields answer, and nothing waits. */
import { assembleRuntime, buildCatalogue } from "@forge/ops";
import type { Catalogue } from "@forge/ops";
import { loadBundleNode } from "@forge/ops/node";
import { compileRecipe, parseRecipeText, validateRecipe } from "@forge/recipe";
import { beforeAll, expect, test } from "vitest";
import { createBakerCore } from "./core.js";

const source = `IN: user
: tip ( any people:int=2 -- num ) "The tip for each." doc "Mine" category
  drop "Tip on a bill bill:num[0..] rate:num=15" ask:ask "Ready" ask:message * 100 / people / ;
: greet ( str -- str ) "Greets." doc "Mine" category
  "hello:choice{Hello|Bye}=Hello" ask:ask swap cat ;
: trip ( str -- str ) "Litres or not." doc "Mine" category
  "km:num litres?:num after?:choice{a|b}" ask:ask null? swap null? and swap drop [ " blank" ] [ " filled" ] if cat ;
: late ( str -- str ) "Asks for what it was given." doc "Mine" category ask:ask ;
`;
const units = [{ name: "user", source }];
const baker = createBakerCore({ loadBundle: loadBundleNode });
let catalogue: Catalogue;
beforeAll(async () => {
  await baker.init({ units });
  const bundle = await loadBundleNode("all");
  catalogue = buildCatalogue(assembleRuntime(bundle, { units }), { bundleVocabs: bundle.vocabs });
});

const step = (op: string, params: object = {}) => ({ kind: "op", op: `user:${op}`, params });
const bake = async (...steps: unknown[]) => {
  const r = await baker.bake({ forge: 1, steps }, new TextEncoder().encode("Ann"), {
    trust: "trusted",
  });
  if (!r.ok) return `${r.error.code} ${r.error.message}`;
  const o = r.output as unknown as Record<string, unknown>;
  return o["text"] ?? o["repr"] ?? o;
};

test("the fields answer what the word asks", async () => {
  expect(await bake(step("greet"))).toBe("HelloAnn");
  expect(await bake(step("greet", { hello: "Bye" }), step("greet"))).toBe("HelloByeAnn");
  expect(await bake(step("tip", { bill: 60, rate: 20 }))).toMatchObject({ value: 6 });
});

test("a field without a default has to be filled in, and is checked", async () => {
  for (const params of [{}, { bill: -1 }]) {
    const checked = validateRecipe({ forge: 1, steps: [step("tip", params)] }, catalogue);
    expect(checked.ok).toBe(false);
    expect(JSON.stringify(checked.issues)).toContain("bill");
  }
  expect(await bake(step("late"))).toContain("needs the values");
});

test("the text form gives the answers by name, and reads back", () => {
  const recipe = { forge: 1, steps: [step("tip", { people: 3, bill: 60 })] };
  const compiled = compileRecipe(recipe, catalogue);
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
  expect(compiled.text).toContain('3 60.0 "bill" ask:as 15.0 "rate" ask:as user:tip');
  const back = parseRecipeText(compiled.text, catalogue);
  const again = validateRecipe(recipe, catalogue);
  if (!back.ok || !again.ok) throw new Error("not read back");
  const again2 = compileRecipe(back.recipe, catalogue);
  expect(again2.ok && again2.text).toBe(compiled.text);
  for (const [from, to] of [
    ['"bill" ask:as', '"rate" ask:as'],
    [' "bill" ask:as', ""],
    ["3 60", '3 "people" ask:as 60'],
    ["3 60", '"x" ask:as 3 60'],
  ] as const)
    expect(parseRecipeText(compiled.text.replace(from, to), catalogue).ok).toBe(false);
});

test("a field that can be left blank is not missed, and the text form reads back without it", async () => {
  for (const params of [{ km: 5 }, { km: 5, after: "a" }, { km: 5, litres: 2, after: "b" }]) {
    const recipe = { forge: 1, steps: [step("trip", params)] };
    expect(validateRecipe(recipe, catalogue).ok).toBe(true);
    const compiled = compileRecipe(recipe, catalogue);
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
    const back = parseRecipeText(compiled.text, catalogue);
    if (!back.ok) throw new Error(JSON.stringify(back.issues));
    const again = compileRecipe(back.recipe, catalogue);
    expect(again.ok && again.text).toBe(compiled.text);
    expect(await bake(step("trip", params))).toBe("after" in params ? "Ann filled" : "Ann blank");
  }
});
