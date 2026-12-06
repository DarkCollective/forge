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
 * WP P6: the effect labels (PACKS.md section 6) and the checks `effect-undeclared` and `effect-unused` (section 2.4), on the
 * pure function and on the generator over the fixture tree with a core primitive that carries `+media`.
 */
import { readFileSync } from "node:fs";
import { CAPABILITY_EFFECTS, EFFECT_LABELS } from "@forge/lang";
import { afterEach, describe, expect, test } from "vitest";
import { checkEffects } from "../src/checks/effects.js";
import type { GenProblem } from "../src/gen/types.js";
import { MANIFEST_EFFECTS } from "../src/names.js";
import { REPO_ROOT, makeTree } from "./tree.js";
import type { TestTree } from "./tree.js";

describe("the effect enum equals the type", () => {
  /** The `enum` found by following `path` through the JSON file. */
  const enumOf = (file: string, path: string[]): unknown => {
    let node: unknown = JSON.parse(readFileSync(`${REPO_ROOT}/${file}`, "utf8"));
    for (const key of path) node = (node as Record<string, unknown>)[key];
    return node;
  };

  test("EFFECT_LABELS, MANIFEST_EFFECTS and the three schemas list the same labels in the same order", () => {
    expect([...EFFECT_LABELS]).toEqual(["+async", "+random", "+time", "+media"]);
    expect([...MANIFEST_EFFECTS]).toEqual([...EFFECT_LABELS]);
    expect(
      enumOf("packages/packs/src/manifest.schema.json", [
        "properties",
        "capabilities",
        "properties",
        "effects",
        "items",
        "enum",
      ]),
    ).toEqual([...EFFECT_LABELS]);
    expect(
      enumOf("packages/lang/src/meta.schema.json", ["properties", "effects", "items", "enum"]),
    ).toEqual([...EFFECT_LABELS]);
    expect(
      enumOf("packages/ops/src/catalogue.schema.json", [
        "$defs",
        "op",
        "properties",
        "effects",
        "items",
        "enum",
      ]),
    ).toEqual([...EFFECT_LABELS]);
  });

  test("there is no +net, and the capabilities are among the labels", () => {
    expect(EFFECT_LABELS as readonly string[]).not.toContain("+net");
    expect([...CAPABILITY_EFFECTS]).toEqual(["+media"]);
    for (const c of CAPABILITY_EFFECTS) expect(EFFECT_LABELS).toContain(c);
  });
});

describe("checkEffects", () => {
  const op = (qname: string, effects: string[]) => ({ qname, effects });

  test("a pack that lists what its ops carry has no problem", () => {
    expect(checkEffects("p", ["+media"], [op("a:x", ["+media"]), op("a:y", [])])).toEqual([]);
    expect(checkEffects("p", [], [op("a:x", [])])).toEqual([]);
  });

  test("base labels need no listing to be carried", () => {
    expect(checkEffects("p", [], [op("a:x", ["+time", "+random", "+async"])])).toEqual([]);
  });

  test("effect-undeclared: an op carries +media and the manifest does not list it", () => {
    const p = checkEffects("p", [], [op("a:x", ["+media"]), op("a:y", ["+media", "+time"])]);
    expect(p.map((x) => x.code)).toEqual(["effect-undeclared", "effect-undeclared"]);
    expect(p.map((x) => x.message)).toEqual([
      "op 'a:x' carries the effect +media, which capabilities.effects does not list",
      "op 'a:y' carries the effect +media, which capabilities.effects does not list",
    ]);
    expect(p[0]).toMatchObject({ pack: "p", path: "/capabilities/effects" });
  });

  test("effect-unused: the manifest lists a label no op carries", () => {
    const p = checkEffects("p", ["+media", "+time"], [op("a:x", ["+time"])]);
    expect(p).toEqual([
      {
        code: "effect-unused",
        pack: "p",
        path: "/capabilities/effects/0",
        message: "capabilities.effects lists +media, which no op of the pack carries",
      },
    ]);
  });

  test("both at once", () => {
    const p = checkEffects("p", ["+time"], [op("a:x", ["+media"])]);
    expect(p.map((x) => x.code)).toEqual(["effect-undeclared", "effect-unused"]);
  });
});

describe("the generator's effect checks (fixture pack whose word calls a +media primitive of core)", () => {
  const trees: TestTree[] = [];
  afterEach(() => {
    for (const t of trees.splice(0)) t.dispose();
  });

  /** The fixture tree with `cx2:grab` (`+media`) in core and a word of pack gamma that calls it. */
  function tree(): TestTree {
    const t = makeTree();
    trees.push(t);
    t.write(
      "core/dist/prims/cx2.js",
      `export const primitives = [
  { vocab: "cx2", name: "grab", effect: "( s:str -- str )", fn: (s) => s, effects: ["+media"], doc: "Grab.", category: "Fixture" },
];
`,
    );
    t.write(
      "packs/gamma/vocab/c1.fth",
      `\\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
IN: c1
: size ( s:str -- int ) "Length." doc "Fixture" category drop 3 ;
: grab ( s:str -- str ) "Grab." doc "Fixture" category s cx2:grab ;
`,
    );
    return t;
  }

  function request(t: TestTree, effects: string[]): void {
    const m = JSON.parse(t.read("packs/gamma/manifest.json")) as Record<string, unknown>;
    m["capabilities"] = { effects };
    t.write("packs/gamma/manifest.json", JSON.stringify(m, null, 2) + "\n");
  }

  const codes = (p: readonly GenProblem[]): string[] => p.map((x) => x.code);

  test("a pack that calls the +media word through its own word must list +media (effect-undeclared)", async () => {
    const t = tree();
    const r = await t.run();
    expect(codes(r.problems)).toEqual(["effect-undeclared"]);
    expect(r.problems[0]).toMatchObject({ pack: "gamma" });
    expect(r.problems[0]?.message).toContain("c1:grab");
  });

  test("a pack that lists +media and uses it has no problem", async () => {
    const t = tree();
    request(t, ["+media"]);
    expect((await t.run()).problems).toEqual([]);
  });

  test("a pack that lists +media and calls nothing that carries it (effect-unused)", async () => {
    const t = makeTree();
    trees.push(t);
    request(t, ["+media"]);
    const r = await t.run();
    expect(codes(r.problems)).toEqual(["effect-unused"]);
    expect(r.problems[0]).toMatchObject({ pack: "gamma", path: "/capabilities/effects/0" });
  });
});
