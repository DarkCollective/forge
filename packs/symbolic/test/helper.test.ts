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
 * The parameter helper of `ext{sym}`: completion (every name it offers parses with the real grammar and unit library, and
 * no function of the grammar is missing), tier 2 in the worker, and the helper's use of it.
 */
import { readFileSync } from "node:fs";
import { getExtKind, registerExtKind } from "@forge/lang";
import type { WorkerPackHost } from "@forge/ops";
import { beforeAll, describe, expect, test } from "vitest";
import { EVAL_FNS } from "../src/kernel/eval.js";
import { COMPARISON_TEXT, VALUE_FNS } from "../src/kernel/valuefns.js";
import { BUILTIN_FNS, CONST_NAMES, UNEVALUATED_FNS } from "../src/kernel/types.js";
import { symKind } from "../src/kinds/sym/kind.js";
import page from "../src/page.js";
import { checkSym } from "../src/ui/check.js";
import { CONSTANTS, FUNCTIONS, UNITS, completeSym } from "../src/ui/complete.js";
import { createSymHelper } from "../src/ui/helper.js";
import worker from "../src/worker.js";
import { loadRuntime } from "./helpers/runtime.js";

beforeAll(async () => {
  await loadRuntime();
  if (getExtKind("sym") === undefined) registerExtKind(symKind);
});

const read = (text: string): unknown => symKind.fromText?.(text);
/** The list at the `|` of a text. */
const at = (marked: string) => completeSym(marked.replace("|", ""), marked.indexOf("|"));
const labels = (marked: string): string[] => at(marked).map((c) => c.label);
const request = (text: string) => ({
  kind: "sym",
  text,
  op: "calculus:definite-integral",
  param: "to",
});

describe("completion", () => {
  test("every function, constant and unit parses with the real grammar and library", () => {
    for (const [name] of FUNCTIONS) {
      const args = ["atan2", "d", "int", "sum"].includes(name) ? "x, y" : "x";
      expect(() => read(`${name}(${args})`), name).not.toThrow();
    }
    for (const [name] of CONSTANTS) expect(() => read(`2*${name}`), name).not.toThrow();
    for (const unit of UNITS) expect(() => read(`1[${unit}]`), unit).not.toThrow();
    expect(new Set(UNITS).size).toBe(UNITS.length);
  });

  test("no function or constant of the grammar is missing", () => {
    const table = readFileSync(new URL("../rules/functions.symlib", import.meta.url), "utf8");
    const derived = [...table.matchAll(/^fn (\w+)\(/gm)].map((m) => m[1] as string);
    expect(derived.length).toBeGreaterThan(5);
    const offered = FUNCTIONS.map(([name]) => name);
    // the comparisons are written with an operator, so they are not offered
    const words = Object.keys(VALUE_FNS).filter((name) => !Object.hasOwn(COMPARISON_TEXT, name));
    const wanted = [...words, ...BUILTIN_FNS, ...EVAL_FNS, ...UNEVALUATED_FNS, ...derived];
    expect(offered.sort()).toEqual([...new Set(wanted)].sort());
    expect(CONSTANTS.map(([name]) => name)).toEqual([...CONST_NAMES]);
  });

  test("a partly typed name is replaced", () => {
    expect(at("1+sq|")).toEqual([
      { label: "sqrt", insert: "sqrt(", detail: "square root", from: 2, to: 4 },
    ]);
    expect(labels("si|")).toEqual(["sign", "sin", "sinh"]);
    expect(at("sq|(x)")[0]?.insert).toBe("sqrt");
    expect(at("𝑥+pi|")).toEqual([]); // typed in full
  });

  test("a single letter, a number and a full name offer nothing; nothing typed offers all", () => {
    for (const text of ["x|", "e|", "s|", "2|", "12si|", "pi|", "xyz|", "2[m|"])
      expect(at(text), text).toEqual([]);
    expect(at("|")).toHaveLength(FUNCTIONS.length + CONSTANTS.length);
    expect(at("1+|")).toHaveLength(FUNCTIONS.length + CONSTANTS.length);
  });

  test("units inside a bracket, and only there", () => {
    expect(labels("2[|")).toEqual([...UNITS]);
    expect(labels("2[m/mi|")).toEqual(["min"]);
    expect(at("2[kP|")).toEqual([{ label: "kPa", insert: "kPa", detail: "unit", from: 2, to: 4 }]);
    expect(labels("2[m]+sq|")).toEqual(["sqrt"]);
  });

  test("a long hostile text is answered at once", () => {
    const start = performance.now();
    for (const piece of ["a", "[", "1", " "]) completeSym(piece.repeat(100_000), 100_000);
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe("tier 2", () => {
  test("a text that parses is ok", () => {
    expect(checkSym(request("pi/2"))).toEqual({ status: "ok" });
    expect(checkSym(request("\f2[km] + x"))).toEqual({ status: "ok" });
  });

  test("an error is a sentence with a position in code points", () => {
    expect(checkSym(request("𝑥+2x"))).toEqual({
      status: "invalid",
      message: "Implicit multiplication is not accepted: write * between the factors.",
      line: 1,
      column: 4,
    });
    expect(checkSym(request("1 +\n2[zz]"))).toMatchObject({ status: "invalid", line: 2 });
    expect(checkSym(request("sin(1, 2)"))).toMatchObject({
      status: "invalid",
      message: "sin takes exactly one argument, got 2.",
      column: 1,
    });
  });

  test("it never throws", () => {
    const texts = ["(".repeat(4096), "2^100000000", "\ud800", "\u0000", "a".repeat(4096), ""];
    for (const text of texts) {
      const answer = checkSym(request(text));
      expect(answer.status).toBe("invalid");
      if (answer.status === "invalid") expect([...answer.message].length).toBeLessThan(310);
    }
  });

  test("the worker entry registers it for the kind sym", () => {
    const kinds: string[] = [];
    worker.activate?.({
      onExtCheck: (kind: string) => void kinds.push(kind),
    } as unknown as WorkerPackHost);
    expect(kinds).toEqual(["sym"]);
  });
});

describe("the helper", () => {
  const signal = new AbortController().signal;
  const ctx = { op: "solving:root", param: "lo" };

  test("it is the page's helper of sym", () => {
    expect(Object.keys(page.helpers)).toEqual(["sym"]);
    const helper = createSymHelper();
    expect(helper.completeLabel).toBe("Functions and units");
    expect(helper.check("2x", ctx)).toMatchObject({ ok: false, column: 2 });
    expect(helper.complete?.("sq", 2, ctx)).toHaveLength(1);
  });

  test("tier 2 passes on the answer of the worker, and rejects when there is none", async () => {
    const helper = createSymHelper();
    const extCheck = (r: { text: string }) => Promise.resolve(checkSym(request(r.text)));
    await expect(helper.checkAsync?.("pi", { ...ctx, extCheck }, signal)).resolves.toEqual({
      ok: true,
    });
    await expect(helper.checkAsync?.("2x", { ...ctx, extCheck }, signal)).resolves.toMatchObject({
      ok: false,
      line: 1,
      column: 2,
    });
    const gone = () => Promise.resolve({ status: "unavailable" as const, reason: "busy" });
    await expect(helper.checkAsync?.("x", { ...ctx, extCheck: gone }, signal)).rejects.toThrow();
    await expect(helper.checkAsync?.("x", ctx, signal)).rejects.toThrow();
  });
});
