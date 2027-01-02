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
import type { Recipe } from "@forge/recipe";
import { describe, expect, it } from "vitest";
import { kindVocabs, readByLink, variablesFor } from "./variables.js";

const rec = (...steps: unknown[]): Recipe => ({ forge: 1, steps }) as Recipe;
const all = ["A", "B", "C"].map((name) => ({ name, data: "[]" }));
const names = (r: Recipe, source = ""): string[] => variablesFor(r, source, all).map((v) => v.name);

describe("the variables that go with a pipeline", () => {
  it("are those that it reads", () => {
    const op = { kind: "op", op: "x:y", params: { p: { var: "B" }, q: { ref: "C" } } };
    expect(names(rec(op, { kind: "op", op: "var:recall", params: { name: "A" } }))).toEqual([
      "A",
      "B",
    ]);
    expect(names(rec({ kind: "register", name: "A", keep: true, steps: [] }))).toEqual([]);
    expect(names(rec({ ...op, disabled: true }))).toEqual([]);
  });
  it("are all of them when a name is not known before the run", () => {
    const by = (name: unknown) => rec({ kind: "op", op: "var:recall", params: { name } });
    expect(names(by({ ref: "x" }))).toEqual(["A", "B", "C"]);
    const user = rec({ kind: "op", op: "user:mine" });
    expect(names(user, ': mine "A" var:rcl ;')).toEqual(["A", "B", "C"]);
    expect(names(user, "USING: hex var ; : mine vars ;")).toEqual(["A", "B", "C"]);
    expect(names(user, ": mine ;")).toEqual([]);
    expect(names(rec(), ': mine "A" var:rcl ;')).toEqual([]);
    expect(names(rec({ kind: "op", op: "algebra:fill-in" }))).toEqual(["A", "B", "C"]);
    expect(names(rec({ kind: "op", op: "algebra:reveal" }))).toEqual(["A", "B", "C"]);
    expect(names(user, ": mine algebra:fill-in ;")).toEqual(["A", "B", "C"]);
    expect(names(user, ': mine "x" "keep" algebra:reveal ;')).toEqual(["A", "B", "C"]);
  });
  it("are left out by a link unless the pipeline has stored them before", () => {
    const recall = (name: string) => ({ kind: "op", op: "var:recall", params: { name } });
    const keep = { kind: "register", name: "A", keep: true, steps: [] };
    const read = readByLink(rec(recall("B"), keep, recall("A"), recall("B")), "");
    expect(read).toEqual({ names: ["B"], any: false });
    expect(readByLink(rec(recall("A"), keep), "").names).toEqual(["A"]);
    expect(readByLink(rec({ kind: "op", op: "algebra:fill-in" }), "").any).toBe(true);
  });
});

describe("the packs that their values need", () => {
  const packs = {
    vocabs: new Map([
      ["matrix", "math"],
      ["calc", "math"],
      ["qty", "units"],
    ]),
    enabled: ["math"],
    kinds: new Map([
      ["matrix", "math"],
      ["qty", "units"],
    ]),
  };
  const vocabs = (data: string): string[] => [...kindVocabs([{ name: "A", data }], packs)];

  it("are found inside lists, and not inside texts", () => {
    expect(vocabs('["ext","matrix","[[1]]"]')).toEqual(["calc"]);
    expect(vocabs('["list",[["int","1"],["ext","matrix","[[1]]"]]]')).toEqual(["calc"]);
    expect(vocabs(JSON.stringify(["str", '["ext","matrix",""]']))).toEqual([]);
    expect(vocabs('["ext","qty","1[m]"]')).toEqual([]);
    expect(vocabs('["ext","table","{}"]')).toEqual([]);
  });
});

describe("code in a step", () => {
  const all = [{ name: "A", data: "1" }] as never;
  const reads = (code: unknown, source = ""): boolean =>
    variablesFor(
      { forge: 1, steps: [{ kind: "op", op: "fl:run", params: { code } }] } as never,
      source,
      all,
    ).length > 0;

  it("gets the variables only when it can read one", () => {
    expect(reads("upper")).toBe(false);
    expect(reads('"A" rcl')).toBe(true);
    expect(reads('"A" var:rcl')).toBe(true);
    expect(reads("algebra:fill-in")).toBe(true);
    expect(reads("tip", ': tip ( -- any ) "A" var:rcl ;')).toBe(true);
    expect(reads({ $var: "A" })).toBe(true);
  });
});
