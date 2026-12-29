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
 * Tier 1 of the check of an `ext{sym}` parameter (`kinds/sym/shape.ts`). The property that matters is that it never
 * refuses a text that `fromText` accepts: it is tried on every string of the parser's own tests and vectors, on printed
 * random expressions and on random runs of tokens. Then its messages and positions, and hostile texts.
 */
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { getExtKind, registerExtKind } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import { symKind } from "../src/kinds/sym/kind.js";
import { parsePayload, symText } from "../src/kinds/sym/payload.js";
import { checkShape, spaceEnds } from "../src/kinds/sym/shape.js";
import { createRng } from "./helpers/rng.js";
import type { Rng } from "./helpers/rng.js";
import { loadRuntime } from "./helpers/runtime.js";

beforeAll(async () => {
  await loadRuntime();
  if (getExtKind("sym") === undefined) registerExtKind(symKind);
});

const accepts = (text: string): boolean => {
  try {
    symKind.fromText?.(text);
    return true;
  } catch {
    return false;
  }
};

const PRODUCT = "Write * for a product, such as 2*x.";

/** Every double-quoted string of the tests and the vectors of the pack. */
function corpus(): string[] {
  const out = new Set<string>();
  for (const dir of ["../test/", "../vocab/"]) {
    const base = fileURLToPath(new URL(dir, import.meta.url));
    for (const name of readdirSync(base)) {
      if (!/\.(ts|json)$/.test(name)) continue;
      for (const m of readFileSync(`${base}${name}`, "utf8").matchAll(/"(?:[^"\\\n]|\\.)*"/g)) {
        try {
          out.add(JSON.parse(m[0]) as string);
        } catch {
          // a string with an escape that JSON does not have
        }
      }
    }
  }
  return [...out];
}

const ATOMS = [
  "x",
  "y",
  "αβ",
  "𝑥",
  "_a1",
  "pi",
  "e",
  "i",
  "2",
  "0",
  "1.5",
  "1e-3",
  "2[m]",
  "(3+4i)[ohm]",
];
const PIECES = [
  ...ATOMS,
  ..."+-*/^()(),=|?.[]",
  " ",
  "\n",
  "\f",
  "\v",
  "\u00a0",
  "sin(",
  "atan2(",
  "f(",
  "e",
  "[V]",
  "<",
  ">=",
  "<>",
  "!",
];

const soup = (rng: Rng): string =>
  Array.from({ length: rng.int(1, 9) }, () => rng.pick(PIECES)).join("");

function expression(rng: Rng, depth: number): string {
  if (depth === 0 || rng.int(0, 3) === 0) return rng.pick(ATOMS);
  const a = expression(rng, depth - 1);
  switch (rng.int(0, 6)) {
    case 6:
      return `(${a})!`;
    case 0:
      return `(${a})`;
    case 1:
      return `-${a}`;
    case 2:
      return `sin(${a})`;
    case 3:
      return `f(${a}, ${expression(rng, depth - 1)})`;
    default:
      return `${a} ${rng.pick([..."+-*/^", "<", "=="])} ${expression(rng, depth - 1)}`;
  }
}

/** Fails on a text that the parser reads and tier 1 refuses. */
function neverRefuses(texts: Iterable<string>): number {
  let accepted = 0;
  for (const text of texts) {
    if (!accepts(text)) continue;
    accepted++;
    expect(checkShape(text), JSON.stringify(text)).toEqual({ ok: true });
  }
  return accepted;
}

describe("tier 1 never refuses what fromText reads", () => {
  test("the strings of the parser's tests and vectors", () => {
    expect(neverRefuses(corpus())).toBeGreaterThan(300);
  });

  test("generated expressions, and their printed forms", () => {
    const rng = createRng(63);
    const texts: string[] = [];
    for (let n = 0; n < 3000; n++) {
      const t = expression(rng, 4);
      texts.push(t);
      if (accepts(t)) texts.push(symText(parsePayload(spaceEnds(t)), Infinity));
    }
    expect(neverRefuses(texts)).toBeGreaterThan(2000);
  });

  test("random runs of tokens", () => {
    const rng = createRng(64);
    expect(neverRefuses(Array.from({ length: 40_000 }, () => soup(rng)))).toBeGreaterThan(1000);
  });

  test("vertical tabs and form feeds at the ends are white space, as in the text ops", () => {
    for (const text of ["\f3", "3\v", " \v\f x+1 \f\n"]) {
      expect(accepts(text), JSON.stringify(text)).toBe(true);
      expect(checkShape(text)).toEqual({ ok: true });
    }
    expect(accepts("x\f+1")).toBe(false); // inside the text the parser is as before
    expect(spaceEnds("\f x\vy \v")).toBe("  x\vy  ");
    expect(accepts("\u00a03")).toBe(false);
  });
});

describe("what tier 1 refuses, and where", () => {
  const cases: readonly (readonly [text: string, message: string, line: number, column: number])[] =
    [
      ["2x", PRODUCT, 1, 2],
      ["x y", PRODUCT, 1, 3],
      ["(x+1)(x-1)", PRODUCT, 1, 6],
      ["2 (x)", PRODUCT, 1, 3],
      ["sin (x)", `${PRODUCT} A function takes ( right after its name: sin(x).`, 1, 5],
      ["(x+1", "This ( is not closed. Add ).", 1, 1],
      ["sin(cos(x)", "This ( is not closed. Add ).", 1, 1],
      ["x+1)", "This ) has no ( before it.", 1, 4],
      [")", "This ) has no ( before it.", 1, 1],
      ["2[m", "This [ is not closed. Add ].", 1, 2],
      ["x]", "This ] has no [ before it.", 1, 2],
      ["x[m]", "Write a unit right after its number, such as 2[m].", 1, 2],
      ["1+()", "Write something between ( and ).", 1, 4],
      ["x+", "Add a number or a name after +.", 1, 3],
      ["x^\n2*", "Add a number or a name after *.", 2, 3],
      ["sin(", "Add a number or a name after (.", 1, 5],
      ["*2", "Add a number or a name before *.", 1, 1],
      ["(x+)", "Add a number or a name before ).", 1, 4],
      ["1,5", "Use , only between the arguments of a function: atan2(1, 2).", 1, 2],
      [
        "(x=1)",
        "Write = only once, and outside all brackets. Two numbers are compared with ==.",
        1,
        3,
      ],
      ["x=1=2", "Write = only once, and outside all brackets.", 1, 4],
      ["x | x=1", "Take out the | and what follows it.", 1, 3],
      ["1.", "Write a digit on both sides of the point, such as 0.5.", 1, 2],
      ["x % 2", "Take out %: it is not part of an expression.", 1, 3],
      ["x\u00a0+1", "Take out U+00A0: it is not part of an expression.", 1, 2],
      ["x\n\u0000", "Take out U+0000: it is not part of an expression.", 2, 1],
      ["𝑥+𝑦 $", "Take out $: it is not part of an expression.", 1, 5],
      ["   ", "Type an expression, such as x^2+1.", 1, 1],
    ];

  test.each(cases)("%j", (text, message, line, column) => {
    expect(accepts(text)).toBe(false);
    expect(checkShape(text)).toEqual({ ok: false, message, line, column });
  });
});

describe("hostile texts", () => {
  const long = (piece: string): string =>
    piece.repeat(Math.ceil(4096 / piece.length)).slice(0, 4096);

  test("4,096 characters of brackets, operators, controls and surrogates, quickly", () => {
    const pieces = ["(", ")", "[", "]", "()", "1[", "(1)[m]", ")(", "f(", "-", "?", "1e", "\u0000"];
    const texts = [...pieces, "\ud800", "\udc00", "𝑥", "a", "9", " ", "\f"].map(long);
    const start = performance.now();
    for (const text of texts) {
      const r = checkShape(text);
      if (!r.ok) expect(r.message.length).toBeLessThan(120);
    }
    expect(performance.now() - start).toBeLessThan(1000);
  });

  test("deep nesting is read without recursion", () => {
    const n = 30_000;
    expect(checkShape(`${"(".repeat(n)}x${")".repeat(n)}`)).toEqual({ ok: true });
    expect(checkShape("(".repeat(60_000)).ok).toBe(false);
  });

  test("a text past the parser's own length is left to tier 2", () => {
    expect(checkShape(")".repeat(70_000))).toEqual({ ok: true });
  });
});
