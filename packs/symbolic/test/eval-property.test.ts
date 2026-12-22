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
 * Property test of `sym:eval` against direct float evaluation (MATH.md section 11): random expressions over small exact
 * numbers, one unknown and the functions are built as text and as a JavaScript closure; the expression with the unknown
 * bound is evaluated exactly, then approximated with `math:>num`, and compared with the closure within a relative
 * tolerance. Seeded and reproducible: a failure reports the seed and the text. Expressions the float side cannot
 * evaluate (a domain error, a zero divisor, a complex value) are skipped on both sides and counted.
 */
import { beforeAll, expect, test } from "vitest";
import { createRng } from "./helpers/rng.js";
import type { Rng } from "./helpers/rng.js";
import { makeRunner } from "./helpers/runtime.js";
import type { Runner } from "./helpers/runtime.js";

let r: Runner;
beforeAll(async () => {
  r = await makeRunner();
});

interface Gen {
  readonly text: string;
  readonly f: (x: number) => number;
}

const FNS: ReadonlyArray<readonly [string, (a: number) => number]> = [
  ["sin", Math.sin],
  ["cos", Math.cos],
  ["atan", Math.atan],
  ["exp", Math.exp],
  ["abs", Math.abs],
  ["sqrt", Math.sqrt],
  ["ln", Math.log],
  ["tanh", Math.tanh],
];

function gen(rng: Rng, depth: number): Gen {
  if (depth <= 0 || rng.int(0, 5) === 0) {
    switch (rng.int(0, 4)) {
      case 0:
        return { text: "x", f: (x) => x };
      case 1:
        return { text: "pi", f: () => Math.PI };
      case 2:
        return { text: "e", f: () => Math.E };
      case 3: {
        const n = rng.int(1, 9);
        const d = rng.int(1, 4);
        return { text: d === 1 ? `${n}` : `(${n}/${d})`, f: () => n / d };
      }
      default: {
        const n = rng.int(1, 99);
        return { text: `${n}`, f: () => n };
      }
    }
  }
  const a = gen(rng, depth - 1);
  switch (rng.int(0, 6)) {
    case 0: {
      const b = gen(rng, depth - 1);
      return { text: `(${a.text}+${b.text})`, f: (x) => a.f(x) + b.f(x) };
    }
    case 1: {
      const b = gen(rng, depth - 1);
      return { text: `(${a.text}-${b.text})`, f: (x) => a.f(x) - b.f(x) };
    }
    case 2:
    case 3: {
      const b = gen(rng, depth - 1);
      return { text: `(${a.text}*${b.text})`, f: (x) => a.f(x) * b.f(x) };
    }
    case 4: {
      const b = gen(rng, depth - 1);
      return { text: `(${a.text}/${b.text})`, f: (x) => a.f(x) / b.f(x) };
    }
    case 5: {
      const k = rng.int(-3, 4);
      return { text: `(${a.text})^${k}`, f: (x) => Math.pow(a.f(x), k) };
    }
    default: {
      const [name, fn] = rng.pick(FNS);
      return { text: `${name}(${a.text})`, f: (x) => fn(a.f(x)) };
    }
  }
}

const close = (a: number, b: number): boolean =>
  Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

test("exact evaluation then >num agrees with float evaluation (seeded, 600 cases)", async () => {
  const rng = createRng(0x4d42);
  let compared = 0;
  let skipped = 0;
  for (let i = 0; i < 600; i++) {
    const g = gen(rng, rng.int(1, 4));
    const x = rng.int(-9, 9) / rng.int(1, 4);
    const want = g.f(x);
    const xs = Number.isInteger(x) ? `${x}` : `rat"${Math.round(x * 12)}/12"`;
    const env = `{ { "x" ${xs} } } >record`;
    const res = await r.run(`sym"${g.text}" ${env} sym:eval math:>num`);
    if (!Number.isFinite(want)) {
      skipped++;
      continue;
    }
    if (!res.ok) {
      // the exact side may refuse what floats accept only as a domain error: sqrt/ln of a negative, or a zero divisor
      expect(["E_RANGE", "E_DIV_ZERO"], `${g.text} x=${x}: ${res.error.message}`).toContain(
        res.error.code,
      );
      skipped++;
      continue;
    }
    const top = res.stack[res.stack.length - 1];
    if (top?.tag !== "num") {
      skipped++; // a complex value (the principal branch) has no float counterpart here
      continue;
    }
    expect(
      close(top.v, want),
      `seed 0x4d42 case ${i}: ${g.text} at x=${x}: ${top.v} vs ${want}`,
    ).toBe(true);
    compared++;
  }
  expect(compared).toBeGreaterThan(250);
  expect(skipped).toBeLessThan(350);
});

test(">num of an expression with the unknown, then substituted, agrees with substituting first (seeded)", async () => {
  const rng = createRng(0x5eed);
  let compared = 0;
  for (let i = 0; i < 150; i++) {
    const g = gen(rng, rng.int(1, 3));
    const x = rng.int(1, 9);
    const a = await r.run(`sym"${g.text}" math:>num { { "x" ${x} } } >record sym:eval`);
    const b = await r.run(`sym"${g.text}" { { "x" ${x} } } >record sym:eval math:>num`);
    if (!a.ok || !b.ok) continue;
    const ta = a.stack[a.stack.length - 1];
    const tb = b.stack[b.stack.length - 1];
    if (ta?.tag === "num" && tb?.tag === "num") {
      expect(close(ta.v, tb.v), `${g.text} x=${x}: ${ta.v} vs ${tb.v}`).toBe(true);
      compared++;
    }
  }
  expect(compared).toBeGreaterThan(40);
});
