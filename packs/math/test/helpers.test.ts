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
 * The parameter helpers of the math pack: tier 1 never refuses a text that `fromText` accepts, its positions, hostile
 * texts, and the tier-2 answer of the worker.
 */
import type { ExtKind } from "@forge/lang";
import { describe, expect, test } from "vitest";
import { cplxKind } from "../src/kinds/cplx/kind.js";
import { matrixKind } from "../src/kinds/matrix/kind.js";
import { ratKind } from "../src/kinds/rat/kind.js";
import { checkCplx, checkMatrix, checkRat } from "../src/kinds/shape.js";
import page from "../src/page.js";
import { checkText } from "../src/ui/check.js";
import vectors from "../vocab/calc.test.json";
import { createRng } from "./helpers/rng.js";

const KINDS = [
  { kind: ratKind, shape: checkRat },
  { kind: cplxKind, shape: checkCplx },
  { kind: matrixKind, shape: checkMatrix },
] as { kind: ExtKind<unknown>; shape: typeof checkRat }[];

const accepts = (kind: ExtKind<unknown>, text: string): boolean => {
  try {
    kind.fromText?.(text);
    return true;
  } catch {
    return false;
  }
};

/** Every string of the vector file, as it is and trimmed. */
function strings(x: unknown, out: string[] = []): string[] {
  if (typeof x === "string") out.push(x, x.trim());
  else if (typeof x === "object" && x !== null) Object.values(x).forEach((v) => strings(v, out));
  return out;
}

const FIXED = [
  "0",
  "-7/2",
  "4/2",
  "1/2+3i",
  "-i",
  "i",
  "1.5-2i",
  "2e-3",
  "3+i",
  "1.0e+3i",
  "[1]",
  "[1 2 3]",
  "[1,2,3]",
  " \n[[1, 2], [3, 4]]\n\t",
  "[[1 2][3]]",
  "[[1/2, -i], [1.5 2e3]]",
];

/** Random texts over the alphabet of the three forms, and random well-formed matrices with a random edit. */
function generated(): string[] {
  const rng = createRng(0x6d63);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rng.float() * xs.length)] as T;
  const alphabet = [..."0123456789+-/.eEi[], \t\n\rx"];
  const cells = ["1", "-2", "3/4", "1.5", "-i", "2+3i", "1e3"];
  const out: string[] = [];
  for (let n = 0; n < 20_000; n++) {
    out.push(Array.from({ length: Math.floor(rng.float() * 12) }, () => pick(alphabet)).join(""));
  }
  for (let n = 0; n < 5_000; n++) {
    const rows = 1 + Math.floor(rng.float() * 3);
    const cols = 1 + Math.floor(rng.float() * 3);
    const row = () =>
      `[${Array.from({ length: cols }, () => pick(cells)).join(pick([", ", " ", ",", " , "]))}]`;
    const text =
      rng.float() < 0.3 ? row() : `[${Array.from({ length: rows }, row).join(pick([",", ", "]))}]`;
    const at = Math.floor(rng.float() * text.length);
    out.push(text, text.slice(0, at) + pick(alphabet) + text.slice(at + 1));
  }
  return out;
}

describe("tier 1", () => {
  test("never refuses a text that fromText accepts", () => {
    const accepted = KINDS.map(() => 0);
    const wrong: string[] = [];
    for (const text of [...FIXED, ...strings(vectors), ...generated()]) {
      KINDS.forEach(({ kind, shape }, k) => {
        if (!accepts(kind, text)) return;
        accepted[k] = (accepted[k] as number) + 1;
        if (!shape(text).ok) wrong.push(`${kind.kind}: ${JSON.stringify(text)}`);
      });
    }
    expect(wrong).toEqual([]);
    for (const n of accepted) expect(n).toBeGreaterThan(100);
  });

  test("gives a message and a position in code points", () => {
    expect(checkMatrix("[[1, 2],\n [3]]")).toEqual({
      ok: false,
      message: "Give this row 2 numbers, as in the first row.",
      line: 2,
      column: 2,
    });
    expect(checkMatrix("[[1, 2], [3, 4]")).toMatchObject({
      message: "Expected ] to close the matrix.",
      column: 16,
    });
    expect(checkMatrix("[[1, 2")).toMatchObject({ message: "Expected ] to close the row." });
    expect(checkMatrix("[\u{1F600}]")).toMatchObject({ line: 1, column: 2 });
    expect(checkRat("1/")).toMatchObject({ ok: false, column: 3 });
    expect(checkCplx("4i+3")).toMatchObject({ message: "Put i last, as in 3+4i.", column: 3 });
    expect(checkCplx("3+")).toMatchObject({ ok: false, column: 3 });
  });

  test("handles hostile texts quickly", () => {
    const hostile = [
      "[".repeat(4096),
      "]".repeat(4096),
      "[[" + "1 ".repeat(2047),
      "[[1]," + " ".repeat(4000),
      "1".repeat(4096) + "x",
      "\u0000",
      "[1\u00002]",
      "\u000b[1]",
      "\ud800",
      "[\udc00]",
    ];
    const start = performance.now();
    for (const text of hostile) {
      for (const { shape } of KINDS) expect(shape(text).ok).toBe(false);
    }
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe("tier 2", () => {
  test("answers ok, or the kind's refusal at its offset", () => {
    expect(checkText(matrixKind as ExtKind<unknown>, "[1 2]")).toEqual({ status: "ok" });
    expect(checkText(matrixKind as ExtKind<unknown>, "[[1],\n [1/0]]")).toEqual({
      status: "invalid",
      message: "The denominator of a fraction is zero.",
      line: 2,
      column: 5,
    });
    expect(checkText(cplxKind as ExtKind<unknown>, "1+2j")).toMatchObject({
      status: "invalid",
      column: 4,
    });
    expect(checkText(ratKind as ExtKind<unknown>, "9".repeat(30_000))).toMatchObject({
      status: "invalid",
    });
  });

  test("never throws", () => {
    const broken = {
      kind: "x",
      fromText: () => {
        throw new TypeError("no");
      },
    } as unknown as ExtKind<unknown>;
    expect(checkText(broken, "1")).toEqual({ status: "unavailable", reason: "error" });
  });

  test("the helper passes the answer on and rejects when the check cannot run", async () => {
    const helper = page.helpers["matrix"]?.() as unknown as {
      checkAsync(t: string, c: object, s: AbortSignal): Promise<unknown>;
    };
    const ask = (answer: object) =>
      helper.checkAsync(
        "[1]",
        { op: "user:f", param: "m", extCheck: () => Promise.resolve(answer) },
        new AbortController().signal,
      );
    expect(await ask({ status: "ok" })).toEqual({ ok: true });
    expect(await ask({ status: "invalid", message: "No.", line: 1, column: 2 })).toEqual({
      ok: false,
      message: "No.",
      line: 1,
      column: 2,
    });
    await expect(ask({ status: "unavailable", reason: "busy" })).rejects.toThrow("busy");
  });
});

describe("the reason calc's matrix and complex parameters stay str", () => {
  test("fromText refuses white space that the ops trim", () => {
    expect(accepts(cplxKind as ExtKind<unknown>, " 3+4i\n")).toBe(false);
    expect(accepts(matrixKind as ExtKind<unknown>, "[1]\u000c")).toBe(false);
  });
});
