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
 * The parameter helper of the qty pack: tier 1 never refuses a text that `parseQty` accepts, its positions, hostile texts,
 * the tier-2 answer of the worker, and the completion of unit names.
 */
import { registerExtKind, getExtKind } from "@forge/lang";
import type { ExtKind } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import { qtyKind } from "../src/kinds/qty/kind.js";
import { parseQty } from "../src/kinds/qty/payload.js";
import { checkQty } from "../src/kinds/qty/shape.js";
import { completeUnit } from "../src/page/helpers/complete.js";
import { UNITS } from "../src/page/helpers/units.js";
import { checkText } from "../src/ui/check.js";
import vectors from "../vocab/quantity.test.json";
import { loadRuntime } from "./helpers/runtime.js";

beforeAll(async () => {
  await loadRuntime();
  if (getExtKind("qty") === undefined) registerExtKind(qtyKind as ExtKind<unknown>);
});

const accepts = (text: string): boolean => {
  try {
    parseQty(text);
    return true;
  } catch {
    return false;
  }
};

function strings(x: unknown, out: string[] = []): string[] {
  if (typeof x === "string") out.push(x, x.trim());
  else if (typeof x === "object" && x !== null) Object.values(x).forEach((v) => strings(v, out));
  return out;
}

const FIXED = [
  "2[m]",
  "1/3[m/s^2]",
  "-9.81[m/s^2]",
  "(3+4i)[ohm]",
  "2[1]",
  "100[degC]",
  "1e3[kg*m/s^2]",
  "2[ m / ( s * s ) ]",
  "2[m^-2]",
  "2[m^ +2]",
  "5[µm]",
  "1[Ω]",
  "1[Å]",
];

/** A small seeded generator (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generated(): string[] {
  const random = seeded(0x71);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)] as T;
  const alphabet = [..."0123456789+-/.eEi()[]^*@ \tmsgkx_µΩ"];
  const parts = ["m", "s", "kg", "(", ")", "*", "/", "^2", "^-1", " ", "1", "@L"];
  const values = ["2", "-1.5", "3/4", "1e2", "(1+2i)", ""];
  const out: string[] = [];
  for (let n = 0; n < 10_000; n++) {
    out.push(Array.from({ length: Math.floor(random() * 10) }, () => pick(alphabet)).join(""));
    const unit = Array.from({ length: 1 + Math.floor(random() * 6) }, () => pick(parts)).join("");
    out.push(`${pick(values)}[${unit}]`);
  }
  return out;
}

describe("tier 1", () => {
  test("never refuses a text that parseQty accepts", () => {
    let accepted = 0;
    const wrong: string[] = [];
    for (const text of [...FIXED, ...strings(vectors), ...generated()]) {
      if (!accepts(text)) continue;
      accepted++;
      if (!checkQty(text).ok) wrong.push(JSON.stringify(text));
    }
    expect(wrong).toEqual([]);
    expect(accepted).toBeGreaterThan(500);
  });

  test("gives a message and a position in code points", () => {
    expect(checkQty("2 m")).toMatchObject({ message: "Expected [ after the number.", column: 2 });
    expect(checkQty("2")).toMatchObject({ message: "Add the unit in [ ], such as [m]." });
    expect(checkQty("2[m")).toMatchObject({ message: "Expected ] to close the unit.", column: 4 });
    expect(checkQty("2[m]x")).toMatchObject({ column: 5 });
    expect(checkQty("2[\u{1D5C6}\n]")).toMatchObject({ line: 1, column: 4 });
    expect(checkQty("m")).toMatchObject({ column: 1 });
  });

  test("handles hostile texts quickly", () => {
    const hostile = [
      "[".repeat(4096),
      "2[" + "(".repeat(4094),
      "1".repeat(4096),
      "1." + "1".repeat(4090) + "e",
      "2[\u0000]",
      "2[\ud800]",
      "\udc00[m]",
      "2[m]" + "\u00a0".repeat(4000),
    ];
    const start = performance.now();
    for (const text of hostile) expect(checkQty(text).ok).toBe(false);
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe("tier 2", () => {
  test("answers ok, or the refusal of parseQty at its offset", () => {
    const kind = qtyKind as ExtKind<unknown>;
    expect(checkText(kind, "2[m]")).toEqual({ status: "ok" });
    expect(checkText(kind, "2[m*zorp]")).toMatchObject({ status: "invalid", line: 1, column: 5 });
    expect(checkText(kind, "(1+i)[degC]")).toMatchObject({ status: "invalid" });
    expect(checkText(kind, "\n 2[m]\u000b")).toEqual({ status: "ok" });
    expect(checkText(kind, "\n 2 m")).toMatchObject({ status: "invalid", line: 2, column: 3 });
    expect(checkQty("\n 2 m")).toMatchObject({ line: 2, column: 3 });
    // inside the parentheses of a complex value there is none, as before
    for (const text of ["( 3+4i)[m]", "(3+4i\n)[m]", "( )[m]"]) {
      expect(checkText(kind, text)).toMatchObject({ status: "invalid" });
    }
  });
});

describe("unit completion", () => {
  test("every unit offered is one the library reads", () => {
    expect(UNITS.length).toBeGreaterThanOrEqual(40);
    expect(UNITS.length).toBeLessThanOrEqual(60);
    expect(UNITS.filter(([u]) => !accepts(`1[${u}]`))).toEqual([]);
    expect(new Set(UNITS.map(([u]) => u)).size).toBe(UNITS.length);
  });

  test("replaces the partly typed unit inside an open bracket", () => {
    const [first] = completeUnit("2[k", 3);
    expect(first).toEqual({ label: "km", insert: "km", detail: "kilometre", from: 2, to: 3 });
    expect(completeUnit("2[m/s*kg]", 7)[0]).toMatchObject({ label: "km", from: 6, to: 8 });
    expect(completeUnit("2[", 2)).toHaveLength(UNITS.length);
    expect(completeUnit("2[M", 3)[0]?.label).toBe("MHz");
  });

  test("offers nothing outside a bracket, in an exponent, or for an unknown name", () => {
    expect(completeUnit("2", 1)).toEqual([]);
    expect(completeUnit("2[m]", 4)).toEqual([]);
    expect(completeUnit("2[m^2", 5)).toEqual([]);
    expect(completeUnit("2[zz", 4)).toEqual([]);
  });
});
