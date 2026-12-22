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
 * Property tests of the `sym` kind (MATH.md section 11): on seeded random expressions, the text of a canonical tree reads
 * back to the same tree (`fromText(toText(p))` equals `p`), canonicalisation is idempotent, and printing is a function of
 * the canonical form. Reproducible: a failure reports its seed and case number. The generator builds the text of an
 * expression with a random shape (sums, differences, products, quotients, powers, negations, calls, quantities,
 * fractions, floats, constants, spaces), so the trees under test come out of the parser, not out of a tree builder.
 */
import { ForgeError, getExtKind, registerExtKind } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import { canonicalise, equalNodes, makeEnv } from "../src/kernel/canon.js";
import { MAX_NODES } from "../src/kernel/types.js";
import { symKind } from "../src/kinds/sym/kind.js";
import { defaultOps, parsePayload, symText } from "../src/kinds/sym/payload.js";
import { createRng } from "./helpers/rng.js";
import type { Rng } from "./helpers/rng.js";
import { loadRuntime } from "./helpers/runtime.js";

beforeAll(async () => {
  await loadRuntime(); // registers rat, cplx and qty, which the leaves need
  if (getExtKind("sym") === undefined) registerExtKind(symKind);
});

const NAMES = ["x", "y", "z", "a", "b", "t", "alpha", "x1", "_u", "\u03c0r", "\u{1d6fc}"];
const FNS = ["sin", "cos", "tan", "exp", "ln", "sqrt", "abs", "atan", "sinh"];
const UNITS = ["m", "s", "kg", "m/s", "km", "m/s^2", "N", "J", "1"];

function number(r: Rng): string {
  switch (r.int(0, 9)) {
    case 0:
      return String(r.bigUint(70));
    case 1:
      return `${r.int(0, 99)}.${r.int(0, 99)}`;
    case 2:
      return `${r.int(1, 9)}e${r.bool() ? "+" : "-"}${r.int(1, 25)}`;
    case 3:
      return `${r.int(0, 9)}.5e${r.int(0, 30)}`;
    default:
      return String(r.int(0, 12));
  }
}

function leaf(r: Rng): string {
  switch (r.int(0, 11)) {
    case 0:
    case 1:
    case 2:
    case 3:
      return r.pick(NAMES);
    case 4:
      return r.pick(["pi", "e", "i"]);
    case 5:
      return `${number(r)}[${r.pick(UNITS)}]`;
    case 6:
      return r.bool()
        ? `(${r.int(1, 9)}/${r.int(2, 9)})[${r.pick(UNITS)}]`
        : `(${r.int(0, 9)}+${r.int(1, 9)}i)[ohm]`;
    default:
      return number(r);
  }
}

/** The text of a random expression of about `budget` operators. */
function expr(r: Rng, budget: number): string {
  if (budget <= 0) return leaf(r);
  const left = r.int(0, budget - 1);
  const a = (): string => expr(r, left);
  const b = (): string => expr(r, budget - 1 - left);
  const sp = (): string => (r.int(0, 3) === 0 ? " " : "");
  switch (r.int(0, 11)) {
    case 0:
    case 1:
      return `${a()}${sp()}+${sp()}${b()}`;
    case 2:
      return `${a()}${sp()}-${sp()}${b()}`;
    case 3:
    case 4:
      return `${a()}${sp()}*${sp()}${b()}`;
    case 5:
      return `${a()}${sp()}/${sp()}${b()}`;
    case 6:
      return `(${a()})^${r.bool() ? "-" : ""}${r.int(0, 4)}`;
    case 7:
      return `(${a()})^(${b()})`;
    case 8:
      return `-${r.bool() ? `(${a()})` : leaf(r)}`;
    case 9:
      return `${r.pick(FNS)}(${a()})`;
    case 10:
      return `(${a()})`;
    default:
      return `f(${a()}, ${b()})`;
  }
}

const SEED = 20261222;
/** Trees that parsed, round-tripped and were canonical: the generator also makes texts that are refused. */
const CASES = 100_000;

describe("round trip and idempotence on random expressions", () => {
  test(`${CASES} seeded random trees`, () => {
    const rng = createRng(SEED);
    const ops = defaultOps();
    const env = makeEnv(ops, { nodeCap: MAX_NODES });
    let checked = 0;
    const refused: Record<string, number> = {};
    let maxNodes = 0;
    const t0 = Date.now();
    let i = 0;
    for (; checked < CASES; i++) {
      const text = expr(rng, rng.int(0, 28));
      let p;
      try {
        p = parsePayload(text);
      } catch (e) {
        // a dimension mismatch, 0 to a negative power, a limit or an exponent the generator cannot see in advance
        if (
          e instanceof ForgeError &&
          ["E_UNITS", "E_DIV_ZERO", "E_LIMIT_VALUE", "E_RANGE"].includes(e.code)
        ) {
          refused[e.code] = (refused[e.code] ?? 0) + 1;
          continue;
        }
        throw new Error(`case ${i} (seed ${SEED}): ${text}: ${String(e)}`, { cause: e });
      }
      const printed = symText(p, Infinity);
      const q = parsePayload(printed);
      if (!equalNodes(ops, p.root, q.root) || p.hash !== q.hash) {
        throw new Error(
          `case ${i} (seed ${SEED}) did not round-trip: ${text}\n  printed ${printed}\n  again   ${symText(q, Infinity)}`,
        );
      }
      if (symText(q, Infinity) !== printed)
        throw new Error(`case ${i} (seed ${SEED}): the printer is not stable on ${printed}`);
      const c = canonicalise(env, p.root);
      if (!equalNodes(ops, c, p.root))
        throw new Error(`case ${i} (seed ${SEED}): canonicalise is not idempotent on ${printed}`);
      maxNodes = Math.max(maxNodes, p.nodes);
      checked++;
    }
    process.stdout.write(
      `property: ${checked} checked, ${JSON.stringify(refused)} refused, up to ${maxNodes} nodes, ${Date.now() - t0} ms\n`,
    );
    expect(checked).toBe(CASES);
    expect(i).toBeLessThan(CASES * 1.4); // most generated texts are valid
    expect(maxNodes).toBeGreaterThan(40);
  }, 120_000);
});

describe("large trees", () => {
  test("a tree of 19000 nodes and one 400 levels deep read back to themselves", () => {
    const ops = defaultOps();
    const wide = Array.from({ length: 4_700 }, (_, i) => `${i % 7}*x${i}^2`).join("+");
    const deep = "f(".repeat(399) + "x" + ")".repeat(399);
    const nested = "x" + "^y".repeat(399);
    for (const text of [wide, deep, nested]) {
      const p = parsePayload(text);
      const q = parsePayload(symText(p, Infinity));
      expect(equalNodes(ops, p.root, q.root)).toBe(true);
      expect(q.hash).toBe(p.hash);
    }
    expect(parsePayload(wide).nodes).toBeGreaterThan(18_000);
    expect(parsePayload(deep).depth).toBe(400);
  });
});
