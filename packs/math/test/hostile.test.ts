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

/*
 * Hostile-input tests for the math pack (MATH.md section 10 and 11, work package M2.7).
 *
 * Part 1: `rat`, `cplx` and `matrix` read hostile text by three routes (the kind's `fromText`, the pipeline-parameter
 * coercion `coerce(str, ext)` which calls it, and the tagged literal in FL source) and every case must fail fast with
 * the right code and offset, inside a small wall-clock bound, without building more than the cap.
 * Part 2: the methods under limits: huge exponents, `det` and `inv` at the 64 by 64 cap with large entries, and the
 * untrusted limits of the worker with the 1024-cell cap that the matrix methods infer from a lowered `maxValueBytes`.
 *
 * Findings are marked `it.fails` with a comment naming the bug, so the suite is green and the bug is on record.
 */
import { DEFAULT_LIMITS, coerce, ext, getExtKind, int, str } from "@forge/lang";
import type { ForgeRuntime, Limits, RunResult, Value } from "@forge/lang";
import { UNTRUSTED_LIMITS } from "@forge/worker";
import { afterAll, beforeAll, describe, expect, it, test } from "vitest";
import {
  MAX_CELLS,
  MAX_CELLS_UNTRUSTED,
  MAX_TEXT,
  maxCellsOf,
  matrixPayload,
  parseMatrix,
} from "../src/kinds/matrix/payload.js";
import { parseRat } from "../src/kinds/rat/payload.js";
import { loadMathRuntime, stackText } from "./helpers/runtime.js";
import { createRng } from "./helpers/rng.js";
import { registerToyKinds } from "./helpers/toy-kinds.js";

let rt: ForgeRuntime;
beforeAll(async () => {
  rt = await loadMathRuntime();
  registerToyKinds();
});

// ---------------------------------------------------------------------------------------------
// Timing
// ---------------------------------------------------------------------------------------------

/** Wall-clock bound of one parse. The slowest case measured is a few milliseconds; the margin is for a loaded CI box. */
const PARSE_BOUND_MS = 250;
/** Safety net for runs that end on a deterministic step or value limit: it only catches a hang, never a slow box. */
const SAFETY_MS = 30_000;
const timings: { name: string; ms: number }[] = [];

function timed<T>(name: string, f: () => T, bound = PARSE_BOUND_MS): T {
  const t0 = performance.now();
  try {
    return f();
  } finally {
    const ms = performance.now() - t0;
    timings.push({ name, ms });
    expect(ms, `${name} took ${ms.toFixed(1)} ms`).toBeLessThan(bound);
  }
}

async function timedAsync<T>(name: string, f: () => Promise<T>, bound: number): Promise<T> {
  const t0 = performance.now();
  try {
    return await f();
  } finally {
    const ms = performance.now() - t0;
    timings.push({ name, ms });
    expect(ms, `${name} took ${ms.toFixed(1)} ms`).toBeLessThan(bound);
  }
}

afterAll(() => {
  const top = [...timings].sort((a, b) => b.ms - a.ms).slice(0, 8);
  console.info(
    `hostile: ${timings.length} timed cases; slowest:\n${top.map((t) => `  ${t.ms.toFixed(1)} ms  ${t.name}`).join("\n")}`,
  );
});

// ---------------------------------------------------------------------------------------------
// Part 1: hostile text
// ---------------------------------------------------------------------------------------------

type Kind = "rat" | "cplx" | "matrix";

interface Case {
  readonly kind: Kind;
  readonly text: string;
  readonly code: "E_COERCE" | "E_LIMIT_VALUE";
  /** The offset `detail.offset` must have (E_COERCE only). */
  readonly offset?: number;
  /** For E_LIMIT_VALUE of a matrix: `detail.what`. */
  readonly what?: string;
}

const c = (kind: Kind, text: string, offset: number): Case => ({
  kind,
  text,
  code: "E_COERCE",
  offset,
});
const lim = (kind: Kind, text: string, what?: string): Case => ({
  kind,
  text,
  code: "E_LIMIT_VALUE",
  what,
});
const rep = (s: string, n: number): string => s.repeat(n);
const label = (t: string): string =>
  t.length > 24 ? `${JSON.stringify(t.slice(0, 16))}...(${t.length})` : JSON.stringify(t);

// Offsets are those of the first character that no form of the kind allows after a valid prefix (UTF-16 index).
const SMALL: readonly Case[] = [
  // --- rat: -? digits ( / digits )? ---
  c("rat", "", 0),
  c("rat", " ", 0),
  c("rat", "\t\n", 0),
  c("rat", "-", 1),
  c("rat", "/", 0),
  c("rat", "1/", 2),
  c("rat", "1/0", 2), // a zero denominator is at the denominator
  c("rat", "0/0", 2),
  c("rat", "--1", 1),
  c("rat", "1//2", 2),
  c("rat", "1/-2", 2),
  c("rat", "1/2/3", 3),
  c("rat", "i i", 0),
  c("rat", "1e999999", 1),
  c("rat", "1.5", 1),
  c("rat", "1_0", 1),
  c("rat", "+1", 0),
  c("rat", "1\u0000", 1),
  c("rat", "\u0000", 0),
  c("rat", "1\u0007/2", 1),
  c("rat", "\ud800", 0), // a lone high surrogate
  c("rat", "1\udc00", 1), // a lone low surrogate
  c("rat", "1/\ud83d", 2),
  c("rat", "\uff11\uff12\uff13", 0), // full-width digits
  c("rat", "\u0661\u0662\u0663", 0), // Arabic-Indic digits
  c("rat", "\u2212" + "1", 0), // U+2212 minus sign, not a hyphen
  c("rat", "1\u2215" + "2", 1), // U+2215 division slash, not a solidus
  c("rat", "1\uff0f2", 1), // full-width solidus
  c("rat", "1\u200b", 1), // zero-width space
  c("rat", "\u00bd", 0), // the vulgar fraction one half
  // --- cplx: a real part, an imaginary part, or both; the real part first ---
  c("cplx", "", 0),
  c("cplx", " ", 0),
  c("cplx", "--1", 1),
  c("cplx", "-", 1),
  c("cplx", "1+", 2),
  c("cplx", "1+i+", 3),
  // The slash of a malformed fraction is reported where the slash is (1), where `rat` reports the place the missing
  // digits were expected (2): a small inconsistency between the two parsers, both inside the offending token.
  c("cplx", "1/", 1),
  c("cplx", "1//2", 1),
  c("cplx", "1+-2i", 2),
  c("cplx", "1+2", 3), // the text ends where an i was needed
  c("cplx", "i+1", 1), // the imaginary part is written last
  c("cplx", "ii", 1),
  c("cplx", "i i", 1),
  c("cplx", "+i", 0),
  c("cplx", "1 + 2i", 1),
  c("cplx", "1+2i\u0000", 4),
  c("cplx", "\u0000", 0),
  c("cplx", "\ud800", 0),
  c("cplx", "1+\ud800i", 2),
  c("cplx", "NaN", 0),
  c("cplx", "Infinity", 0),
  c("cplx", "\uff11+\uff12i", 0),
  c("cplx", "1\u22122i", 1), // U+2212 as the sign of the imaginary part
  c("cplx", "1+2\u2148", 3), // U+2148 double-struck i, not the letter i
  c("cplx", "1/0+i", 2),
  c("cplx", "1+1/0i", 4),
  c("cplx", "1e999999", 0), // a part too large for a double
  c("cplx", "1e999999i", 0),
  c("cplx", "1+1e999999i", 2),
  c("cplx", "1e400", 0),
  // --- matrix: [[row], [row]] or [vector] ---
  c("matrix", "", 0),
  c("matrix", " ", 1),
  c("matrix", " \t\r\n ", 5),
  c("matrix", "[", 1),
  c("matrix", "]", 0),
  c("matrix", "[]", 1),
  c("matrix", "[[]]", 1),
  c("matrix", "[ ]", 2),
  c("matrix", "[[1,2]", 6),
  c("matrix", "[[1,2]]]", 7),
  c("matrix", "[1 2", 4),
  c("matrix", "[1 2]x", 5),
  c("matrix", "[[1,2],[3]]", 7), // a ragged matrix, at the `[` of the short row
  c("matrix", "[[1,2],[3,4,5]]", 7),
  c("matrix", "[[1,[2]]]", 4), // a matrix cell inside a matrix
  c("matrix", "[[[1]]]", 2),
  c("matrix", "[[1 2] [3 4]]", 7), // a comma between rows is required
  c("matrix", "[[1,2],,[3,4]]", 7),
  c("matrix", "[1,,2]", 3),
  c("matrix", "[,1]", 1),
  c("matrix", "[1,]", 3),
  c("matrix", "[[1,2],]", 7),
  c("matrix", "[\u0000]", 1),
  c("matrix", "[1\u0000]", 1),
  c("matrix", "[1 \u0000]", 3),
  c("matrix", "[\ud800]", 1),
  c("matrix", "[1 \udc00]", 3),
  c("matrix", "[\uff11]", 1),
  c("matrix", "[1\u00a02]", 1), // a no-break space is not a separator
  c("matrix", "[1\u20282]", 1), // nor is U+2028
  c("matrix", "[1\u22122]", 1),
  c("matrix", "[1 --1]", 3),
  c("matrix", "[1//2]", 1),
  c("matrix", "[1/0]", 3),
  c("matrix", "[1e999999]", 1),
  c("matrix", "[1.]", 1),
  c("matrix", "[.5]", 1),
  c("matrix", "[0x10]", 1),
  c("matrix", "[NaN]", 1),
  c("matrix", "[-]", 1),
  c("matrix", "[+1]", 1),
  c("matrix", "[1+]", 1),
  c("matrix", "[" + rep("[", 100000), 2), // deep brackets: refused at the third, not recursed into
  c("matrix", rep("[", 100000), 2),
  c("matrix", rep("]", 100000), 0),
  c("matrix", "[[" + rep("1,", 3) + "[" + rep("[", 100000), 8),
];

/** Outer white space: `fromText` (and so the coercion) ignores it (M6.3); a literal is read strictly, at this offset. */
const OUTER_SPACE: readonly Case[] = [c("rat", " 1", 0), c("rat", "1 ", 1), c("cplx", "1+2i ", 4)];

/** Cases that are refused by a limit: the check happens, and the code is E_LIMIT_VALUE. */
const BIG: readonly Case[] = [
  lim("rat", rep("9", 19730)),
  lim("rat", rep("9", 100000)),
  lim("rat", rep("9", 5_000_000)),
  lim("rat", "1/" + rep("9", 5_000_000)),
  lim("rat", "-" + rep("1", 300000)),
  lim("rat", `${2n ** 65536n}`),
  lim("cplx", rep("9", 5_000_000) + "i"),
  lim("cplx", "1+" + rep("9", 5_000_000) + "i"),
  lim("cplx", "1/" + rep("9", 100000) + "+i"),
  lim("matrix", "[" + rep("1 ", 100000) + "]", "columns"), // a very long row
  lim("matrix", "[[" + rep("1,", 300) + "1]]", "columns"),
  lim("matrix", "[" + rep("[1],", 100000) + "[1]]", "rows"), // many rows
  lim("matrix", "[" + rep("[1],", 256) + "[1]]", "rows"),
  lim("matrix", "[" + rep(`[${rep("1,", 99)}1],`, 100) + `[${rep("1,", 99)}1]]`, "cells"), // 101 x 100 cells
  lim("matrix", "[[" + rep("9", 30000) + "]]"),
  lim("matrix", "[" + rep("9", 70000) + "]"),
  lim("matrix", "[1 " + rep("9", 5_000_000) + "]"),
];

/** A body that FL source can carry as a literal without escapes. */
const printable = (t: string): boolean =>
  /^[\x20-\x7e]*$/.test(t) && !t.includes('"') && !t.includes("\\") && t.length < 60000;

function readBy(route: "fromText" | "coerce", k: Kind, text: string): unknown {
  if (route === "fromText")
    return (getExtKind(k) as { fromText(t: string): unknown }).fromText(text);
  return coerce(str(text), "ext", undefined, k);
}

function caught(f: () => unknown): { code: string; detail: Record<string, unknown> } | undefined {
  try {
    f();
    return undefined;
  } catch (e) {
    const err = e as { code?: string; detail?: Record<string, unknown> };
    if (err.code === undefined) throw e;
    return { code: err.code, detail: err.detail ?? {} };
  }
}

describe("hostile text: the kind's fromText, the parameter coercion and the literal agree, fast", () => {
  for (const k of ["rat", "cplx", "matrix"] as const) {
    describe(`${k}`, () => {
      const cases = [...SMALL, ...BIG].filter((x) => x.kind === k);
      for (const cs of cases) {
        test(`${label(cs.text)} is ${cs.code}${cs.offset === undefined ? "" : ` at ${cs.offset}`}`, async () => {
          for (const route of ["fromText", "coerce"] as const) {
            const e = timed(`${k} ${route} ${label(cs.text)}`, () =>
              caught(() => readBy(route, k, cs.text)),
            );
            expect(e, `${route} must refuse`).toBeDefined();
            // A matrix text over 64 KiB is refused by its length alone, before it is read (MATH.md section 10).
            const overText = k === "matrix" && cs.text.length > MAX_TEXT;
            expect(e?.code, route).toBe(overText ? "E_LIMIT_VALUE" : cs.code);
            if (overText) expect(e?.detail.what, `${route} what`).toBe("text");
            else {
              if (cs.offset !== undefined)
                expect(e?.detail.offset, `${route} offset`).toBe(cs.offset);
              if (cs.what !== undefined) expect(e?.detail.what, `${route} what`).toBe(cs.what);
            }
            if (cs.code === "E_LIMIT_VALUE") expect(e?.detail.limit).toBeGreaterThan(0);
          }
          if (printable(cs.text)) {
            const r = await timedAsync(
              `${k} literal ${label(cs.text)}`,
              () => rt.run(`${k}"${cs.text}"`),
              PARSE_BOUND_MS * 4,
            );
            expect(r.ok).toBe(false);
            if (r.ok) return;
            // A literal the parser refuses is E_SYNTAX at compile time, with the kind's offset (LANGUAGE-0.3.md 6.4).
            expect(r.error.code).toBe("E_SYNTAX");
            expect(r.error.detail).toMatchObject({ kind: k, tag: k });
            if (cs.offset !== undefined)
              expect(r.error.detail).toMatchObject({ offset: cs.offset });
            expect(r.steps).toBe(0);
          }
        });
      }
    });
  }

  test("outer white space is accepted by fromText and the coercion, not by the literal", async () => {
    for (const cs of OUTER_SPACE) {
      for (const route of ["fromText", "coerce"] as const) {
        expect(
          caught(() => readBy(route, cs.kind, cs.text)),
          route,
        ).toBeUndefined();
      }
      const r = await rt.run(`${cs.kind}"${cs.text}"`);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.detail).toMatchObject({ kind: cs.kind, offset: cs.offset });
    }
  });

  test("the case table covers every route and kind (a guard against an empty table)", () => {
    expect(SMALL.length + BIG.length).toBeGreaterThan(120);
    for (const k of ["rat", "cplx", "matrix"] as const) {
      expect([...SMALL, ...BIG].filter((x) => x.kind === k).length).toBeGreaterThan(20);
    }
  });
});

describe("hostile text: what is accepted stays small and exact", () => {
  test("leading zeros and long runs of zeros are cheap and do not count as digits", () => {
    const p = timed("rat 3M zeros then 1", () => parseRat(rep("0", 3_000_000) + "1"));
    expect(p.n).toBe(1n);
    expect(p.d).toBe(1n);
    const q = timed("rat zeros over zeros", () =>
      parseRat(rep("0", 1_000_000) + "7/" + rep("0", 1_000_000) + "21"),
    );
    expect([q.n, q.d]).toEqual([1n, 3n]);
  });

  test("the bit cap is exact: 2^65535 (65536 bits) is a rat, 2^65536 is not, and 1/2^65535 is too", () => {
    expect(parseRat(`${2n ** 65535n}`).n).toBe(2n ** 65535n);
    expect(parseRat(`1/${2n ** 65535n}`).d).toBe(2n ** 65535n);
    const e = caught(() => parseRat(`${2n ** 65536n}`));
    expect(e?.code).toBe("E_LIMIT_VALUE");
    expect(e?.detail).toMatchObject({ limit: 65536, value: 65537 });
    // A lower maxIntBits is honoured by the same parse.
    expect(caught(() => parseRat(`${2n ** 64n}`, 64))?.code).toBe("E_LIMIT_VALUE");
    expect(parseRat(`${2n ** 63n}`, 64).n).toBe(2n ** 63n);
  });

  test("the digit run is refused before the bigint is built: the reported size is the cap + 1, not the size of the text", () => {
    // 5 million digits are 16.6 million bits. A check made after BigInt() would report that size (and take far longer);
    // the pre-check of parseRat refuses on the digit count and reports maxIntBits + 1.
    const e = timed("rat 5M digits", () => caught(() => parseRat(rep("9", 5_000_000))));
    expect(e?.code).toBe("E_LIMIT_VALUE");
    expect(e?.detail).toMatchObject({ limit: 65536, value: 65537 });
    const small = caught(() => parseRat(rep("9", 30), 64));
    expect(small?.detail).toMatchObject({ limit: 64, value: 65 }); // 30 digits are 100 bits
  });

  test("a matrix text is cut off at the first cell over the cap, before the cell after it is looked at", () => {
    // 64 rows of 64 cells are 4096 cells; the next row starts with a cell over the cap and then holds garbage that
    // would be E_COERCE if the parser read it. It is E_LIMIT_VALUE at the 4097th cell, so no cell is built for it.
    const row = (n: number): string => `[${rep("1,", n - 1)}1]`;
    const full = "[" + rep(`${row(64)},`, 64); // 64 rows, 4096 cells
    const e = caught(() => parseMatrix(`${full}[@@@ @@@]]`));
    expect(e?.code).toBe("E_LIMIT_VALUE");
    expect(e?.detail).toMatchObject({ what: "cells", limit: MAX_CELLS, value: MAX_CELLS + 1 });
    // The same text under the untrusted cap stops at 1025.
    const full32 = "[" + rep(`${row(32)},`, 32);
    const u = caught(() => parseMatrix(`${full32}[@@@]]`, { maxCells: MAX_CELLS_UNTRUSTED }));
    expect(u?.detail).toMatchObject({
      what: "cells",
      limit: MAX_CELLS_UNTRUSTED,
      value: MAX_CELLS_UNTRUSTED + 1,
    });
    // The column cap likewise: the 257th token is counted before it is read as a number.
    const w = caught(() => parseMatrix(`[${rep("1 ", 256)}@@@]`));
    expect(w?.detail).toMatchObject({ what: "columns", limit: 256, value: 257 });
    // And exactly at the caps the text is accepted.
    expect(parseMatrix(`[${rep(`${row(64)},`, 63)}${row(64)}]`).cells.length).toBe(MAX_CELLS);
    expect(parseMatrix(`[${rep("1 ", 255)}1]`).cols).toBe(256);
  });

  test("a matrix of 256 rows of 1 cell is accepted, 257 are not, however long the rest of the text is", () => {
    expect(timed("256 rows", () => parseMatrix("[" + rep("[1],", 255) + "[1]]")).rows).toBe(256);
    const e = timed("10K of rows", () =>
      caught(() => parseMatrix("[" + rep("[1],", 10_000) + "[1]]")),
    );
    expect(e?.detail).toMatchObject({ what: "rows", limit: 256, value: 257 });
  });

  test("white space alone is accepted around a matrix and cannot be made to cost more than its length", () => {
    const m = timed("60K of white space", () =>
      parseMatrix("[" + rep(" ", 30_000) + "1" + rep("\n", 30_000) + "]"),
    );
    expect(m.cells.length).toBe(1);
    expect(
      timed("padding", () => parseMatrix(`${rep(" ", 30_000)}[[1, 2]]${rep("\t", 30_000)}`)).cols,
    ).toBe(2);
  });

  // M2.7b: `parseMatrix` refuses a text over 64 KiB (MATH.md section 10) before it reads a character.
  it("a matrix body over 64 KiB is refused with E_LIMIT_VALUE (MATH.md section 10)", () => {
    const body = "[" + rep(" ", 70_000) + "1]";
    expect(caught(() => parseMatrix(body))?.code).toBe("E_LIMIT_VALUE");
  });

  test("a seeded fuzz of short random strings over the alphabet of the three kinds never hangs and only gives the three codes", () => {
    const alphabet = [
      "0",
      "1",
      "9",
      "/",
      "-",
      "+",
      "i",
      ".",
      "e",
      "E",
      ",",
      " ",
      "[",
      "]",
      "\u0000",
      "\ud800",
      "\uff11",
      "x",
    ];
    const rng = createRng(31337);
    const seen = new Set<string>();
    for (let n = 0; n < 6000; n++) {
      const text = Array.from({ length: rng.int(0, 14) }, () => rng.pick(alphabet)).join("");
      for (const k of ["rat", "cplx", "matrix"] as const) {
        const e = timed(`fuzz ${k}`, () => caught(() => readBy("fromText", k, text)));
        if (e !== undefined) {
          seen.add(e.code);
          expect(["E_COERCE", "E_LIMIT_VALUE"], `${k} ${label(text)}`).toContain(e.code);
          if (e.code === "E_COERCE") {
            const off = e.detail.offset as number;
            expect(
              Number.isInteger(off) && off >= 0 && off <= text.length,
              `${k} ${label(text)} offset ${off}`,
            ).toBe(true);
          }
        }
      }
    }
    expect(seen.has("E_COERCE")).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// Part 2: methods under limits
// ---------------------------------------------------------------------------------------------

type RunO = {
  limits?: Partial<Limits>;
  stack?: readonly Value[];
  options?: Record<string, string | number | boolean>;
};
const run = (src: string, o: RunO = {}): Promise<RunResult> => rt.run(src, o);
const codeOf = (r: RunResult): string => (r.ok ? "ok" : r.error.code);

describe("huge exponents are refused before they are computed, and the cheap ones stay cheap", () => {
  const rat = 'rat"3/2"';
  test("rat pow: a power whose size is over maxIntBits is E_LIMIT_VALUE within a few steps, for any exponent", async () => {
    for (const e of [
      "100000",
      "1000000000000",
      "-1000000000000",
      "1180591620717411303424",
      "-1180591620717411303424",
      `${10n ** 40n}`,
    ]) {
      const r = await timedAsync(`rat pow ${e}`, () => run(`${rat} ${e} pow`), SAFETY_MS);
      expect(codeOf(r), e).toBe("E_LIMIT_VALUE");
      expect(r.steps, e).toBeLessThan(10);
    }
    // At the cap itself: 3/2 to the 100 is small, and 2^k hits exactly maxIntBits.
    expect((await run(`${rat} 100 pow`)).ok).toBe(true);
    expect((await run('rat"2" 65535 pow')).ok).toBe(true);
    expect(codeOf(await run('rat"2" 65536 pow'))).toBe("E_LIMIT_VALUE");
    expect(codeOf(await run('rat"2" 65536 pow', { limits: { maxIntBits: 128 } }))).toBe(
      "E_LIMIT_VALUE",
    );
  });

  test("the bases whose powers stay small are exact for any exponent: 0, 1, -1 and the unit i", async () => {
    expect(stackText(await run('rat"1" 1000000000000000000 pow'))).toBe("int:1");
    expect(stackText(await run('rat"-1" 1000000000000000001 pow'))).toBe("int:-1");
    expect(stackText(await run('rat"0" 1000000000000000000 pow'))).toBe("int:0");
    expect(codeOf(await run('rat"0" -1 pow'))).toBe("E_DIV_ZERO");
    expect(stackText(await run('cplx"i" 1000000000000 pow'))).toBe("int:1");
    expect(stackText(await run('cplx"-1+0i" 1000000000001 pow'))).toBe("int:-1");
    expect(
      stackText(await run(`matrix"[[1, 0], [0, 1]]" ${10n ** 30n} pow`)).startsWith("matrix:"),
    ).toBe(true);
    const idSteps = (await run(`matrix"[[1, 0], [0, 1]]" ${10n ** 30n} pow`)).steps;
    expect(idSteps).toBeLessThan(5000); // 100 squarings, not 10^30 products
  });

  test("cplx and matrix pow stop at the size cap on the way, in a bounded number of steps, with the same count every time", async () => {
    for (const src of [
      'cplx"1+i" 1000000000000 pow',
      'matrix"[[1, 1], [1, 0]]" 1000000 pow',
      'matrix"[[1, 1], [1, 0]]" 1000000000000 pow',
      'matrix"[[1, 1], [1, 0]]" -1000000 pow',
    ]) {
      const a = await timedAsync(src, () => run(src), SAFETY_MS);
      const b = await run(src);
      expect(codeOf(a), src).toBe("E_LIMIT_VALUE");
      expect(b.steps, src).toBe(a.steps);
      expect(a.steps, src).toBeLessThan(20_000);
    }
  });

  test("an int pow beyond the cap, and a power of a plain int, is core's refusal and the pack does not change it", async () => {
    expect(codeOf(await run("2 100000000 pow"))).toBe("E_LIMIT_VALUE");
    expect(codeOf(await run("2 1000000000000 pow"))).toBe("E_LIMIT_VALUE");
    expect(codeOf(await run("2 100 pow"))).toBe("ok");
  });
});

describe("det and inv at the 64 by 64 cap with large entries stop deterministically", () => {
  const grid = (n: number, entry: (i: number, j: number) => string): string =>
    "[" +
    Array.from(
      { length: n },
      (_, i) => "[" + Array.from({ length: n }, (_, j) => entry(i, j)).join(",") + "]",
    ).join(",") +
    "]";
  const rng = createRng(2026_12_21);
  const big = (bits: number): Value =>
    // built from cells: the text of a 64 by 64 matrix of 2000-bit entries is over the 64 KiB text cap
    ext(
      "matrix",
      matrixPayload(
        64,
        64,
        false,
        Array.from({ length: 64 * 64 }, () => int(rng.bigInt(bits))),
      ),
    );
  let wide: Value;
  let narrow: Value;
  beforeAll(() => {
    wide = big(2000);
    narrow = big(8);
  });
  const sameTwice = async (src: string, o: RunO): Promise<[RunResult, RunResult]> => [
    await run(src, o),
    await run(src, o),
  ];

  test("maxSteps: E_LIMIT_STEPS at the same step on every run, for det and inv, at three limits", async () => {
    for (const word of ["matrix:det", "matrix:inv"]) {
      for (const maxSteps of [5_000, 50_000, 400_000]) {
        const [a, b] = await timedAsync(
          `${word} ${maxSteps}`,
          () => sameTwice(word, { stack: [wide], limits: { maxSteps } }),
          SAFETY_MS,
        );
        expect(codeOf(a), `${word} ${maxSteps}`).toBe("E_LIMIT_STEPS");
        expect(b.steps).toBe(a.steps);
        expect(a.steps).toBeGreaterThan(maxSteps);
        expect(a.steps).toBeLessThan(maxSteps + 20_000); // stopped promptly: one bigint row operation charges in a lump
        expect(a.ok ? 0 : a.error.detail).toMatchObject({ limit: maxSteps });
      }
    }
  });

  test("maxIntBits: E_LIMIT_VALUE as the entries grow past the cap, at the same step on every run", async () => {
    const mid = big(1000);
    for (const word of ["matrix:det", "matrix:inv"]) {
      const [a, b] = await timedAsync(
        `${word} maxIntBits`,
        () => sameTwice(word, { stack: [mid], limits: { maxIntBits: 4096 } }),
        SAFETY_MS,
      );
      expect(codeOf(a), word).toBe("E_LIMIT_VALUE");
      expect(b.steps).toBe(a.steps);
      expect(a.ok ? 0 : a.error.detail).toMatchObject({ limit: 4096 });
    }
  });

  test("the default limits and the untrusted limits end the run with a limit error, in bounded time and at a fixed step", async () => {
    const [a, b] = await timedAsync(
      "det wide default",
      () => sameTwice("matrix:det", { stack: [wide] }),
      SAFETY_MS,
    );
    expect(codeOf(a)).toBe("E_LIMIT_STEPS");
    expect(b.steps).toBe(a.steps);
    expect(a.steps).toBeGreaterThan(DEFAULT_LIMITS.maxSteps);
    // A 64x64 matrix is over the untrusted cap of 1024 cells: refused at once, not after the work (M2.7b).
    const refused = await run("matrix:det", { stack: [wide], limits: UNTRUSTED_LIMITS });
    expect(codeOf(refused)).toBe("E_LIMIT_VALUE");
    expect(refused.steps).toBeLessThan(50);
    // A 32x32 matrix of wide entries is within the cap and still ends at the step limit.
    const mid = ext(
      "matrix",
      matrixPayload(
        32,
        32,
        false,
        Array.from({ length: 32 * 32 }, () => int(rng.bigInt(2000))),
      ),
    );
    const [u, v] = await timedAsync(
      "det 32x32 wide untrusted",
      () => sameTwice("matrix:det", { stack: [mid], limits: UNTRUSTED_LIMITS }),
      SAFETY_MS,
    );
    // The entries outgrow the untrusted maxIntBits before the steps run out: either limit ends it, at a fixed step.
    expect(["E_LIMIT_STEPS", "E_LIMIT_VALUE"]).toContain(codeOf(u));
    expect(codeOf(v)).toBe(codeOf(u));
    expect(v.steps).toBe(u.steps);
  });

  test("small entries finish: det of a dense 64x64 of 8-bit entries is ok and its step count is stable", async () => {
    const [a, b] = await timedAsync(
      "det narrow",
      () => sameTwice("matrix:det", { stack: [narrow] }),
      SAFETY_MS,
    );
    expect(a.ok).toBe(true);
    expect(b.steps).toBe(a.steps);
    expect(a.steps).toBeGreaterThan(100_000);
    expect(a.steps).toBeLessThan(DEFAULT_LIMITS.maxSteps);
  });

  // OBSERVATION (M2.7), not asserted as a bug: inv of a dense 64x64 with 8-bit entries needs more than the default
  // 10 million steps, where det needs about 2 million. The largest square matrix of section 5.6 therefore cannot be
  // inverted by default unless it is sparse; pinned here so a change to the cost model is noticed.
  test("inv of a dense 64x64 of 8-bit entries exceeds the default step budget (a known cost, pinned)", async () => {
    const r = await timedAsync(
      "inv narrow",
      () => run("matrix:inv", { stack: [narrow] }),
      SAFETY_MS,
    );
    expect(codeOf(r)).toBe("E_LIMIT_STEPS");
  });

  test("a singular or a sparse 64x64 is cheap: identity, and the inverse of the identity", async () => {
    expect(stackText(await run("64 matrix:identity matrix:det"))).toBe("int:1");
    const inv = await run("64 matrix:identity matrix:inv");
    expect(inv.ok).toBe(true);
    expect(inv.steps).toBeLessThan(DEFAULT_LIMITS.maxSteps);
    const zero = ext("matrix", parseMatrix(grid(64, () => "0")));
    expect(stackText(await run("matrix:det", { stack: [zero] }))).toBe("int:0");
    const sing = await run("matrix:inv", { stack: [zero] });
    expect(!sing.ok && sing.error.code).toBe("E_RANGE");
    expect(!sing.ok && sing.error.detail).toMatchObject({ reason: "singular" });
  });
});

describe("untrusted limits: the 1024-cell cap is inferred from a lowered maxValueBytes", () => {
  const grid = (r: number, c: number): string =>
    "[" +
    Array.from(
      { length: r },
      () => "[" + Array.from({ length: c }, () => "1").join(",") + "]",
    ).join(",") +
    "]";
  const m = (r: number, c: number): Value => ext("matrix", parseMatrix(grid(r, c)));
  /** An invertible matrix of n x n cells (2 on the diagonal), so a refusal is the cap and not "singular". */
  const diag = (n: number): Value =>
    ext(
      "matrix",
      parseMatrix(
        "[" +
          Array.from(
            { length: n },
            (_, i) =>
              "[" + Array.from({ length: n }, (_, j) => (i === j ? "2" : "0")).join(",") + "]",
          ).join(",") +
          "]",
      ),
    );
  const cellsError = async (src: string, stack: Value[], limits: Partial<Limits>) => {
    const r = await run(src, { stack, limits });
    return r.ok ? undefined : r.error;
  };

  test("the heuristic: any maxValueBytes below the default is untrusted, the default and above are not", () => {
    expect(maxCellsOf({ maxValueBytes: UNTRUSTED_LIMITS.maxValueBytes ?? 0 })).toBe(
      MAX_CELLS_UNTRUSTED,
    );
    expect(maxCellsOf({ maxValueBytes: DEFAULT_LIMITS.maxValueBytes - 1 })).toBe(
      MAX_CELLS_UNTRUSTED,
    );
    expect(maxCellsOf({ maxValueBytes: DEFAULT_LIMITS.maxValueBytes })).toBe(MAX_CELLS);
    expect(maxCellsOf({ maxValueBytes: DEFAULT_LIMITS.maxValueBytes * 2 })).toBe(MAX_CELLS);
  });

  test("a 32x32 matrix passes under UNTRUSTED_LIMITS and every operation that would make a bigger one is E_LIMIT_VALUE with limit 1024", async () => {
    const a = m(32, 32);
    const ok = await run("neg", { stack: [a], limits: UNTRUSTED_LIMITS });
    expect(ok.ok).toBe(true);
    const wide = m(33, 32);
    for (const [src, stack] of [
      ["neg", [wide]],
      ["2 *", [wide]],
      ["matrix:transpose", [wide]],
      ["rev", [wide]],
      ["cat", [a, a]], // 2048 cells
      ["+", [wide, wide]],
      ["1 pow", [diag(33)]],
      ["matrix:inv", [diag(33)]],
    ] as const) {
      const e = await cellsError(src, [...stack], UNTRUSTED_LIMITS);
      expect(e?.code, src).toBe("E_LIMIT_VALUE");
      expect(e?.detail, src).toMatchObject({ what: "cells", limit: MAX_CELLS_UNTRUSTED });
    }
    // The same operations are fine in a trusted run (up to 4096 cells).
    for (const [src, stack] of [
      ["neg", [wide]],
      ["cat", [a, a]],
      ["+", [wide, wide]],
      ["matrix:transpose", [wide]],
    ] as const) {
      expect((await run(src, { stack: [...stack] })).ok, src).toBe(true);
    }
  });

  test("a product whose result is over the cap is refused before any cell is computed, even when the operands are small", async () => {
    const col = m(40, 1);
    const row = m(1, 40);
    const r = await run("*", { stack: [col, row], limits: UNTRUSTED_LIMITS }); // 1600 cells
    expect(!r.ok && r.error.code).toBe("E_LIMIT_VALUE");
    expect(r.steps).toBeLessThan(20);
    expect((await run("*", { stack: [col, row] })).ok).toBe(true);
  });

  test("the cap follows maxValueBytes only: tightening another limit does not make a run untrusted", async () => {
    const wide = m(33, 32);
    expect(
      (await run("neg", { stack: [wide], limits: { maxSteps: 1_000_000, maxIntBits: 4096 } })).ok,
    ).toBe(true);
    const e = await cellsError("neg", [wide], { maxValueBytes: DEFAULT_LIMITS.maxValueBytes - 1 });
    expect(e?.code).toBe("E_LIMIT_VALUE");
  });

  // ACCEPTED LIMITATION (M2.7b, owner 2026-12-21; MATH.md section 5.6 note): the untrusted cap of 1024 cells is
  // applied by the methods, which infer it from a lowered `maxValueBytes`. A literal or a `fromText` is parsed
  // without the run's limits (`matrixTag.parse` and `fromText` cannot see them, and `packages/*` is frozen), so an
  // untrusted run can carry a literal of up to 4096 cells. `len` and `nth` accept it; every other method refuses it
  // at once, before doing any work (`refuseOver`), so the cost is bounded by the 64 KiB text cap.
  test("today the literal is accepted and the first method refuses it, at once (accepted limitation, pinned)", async () => {
    const lit = await run(`matrix"${grid(33, 32)}" len`, { limits: UNTRUSTED_LIMITS });
    expect(stackText(lit)).toBe("int:33");
    for (const w of ["neg", "matrix:transpose", "rev", "2 *"]) {
      const used = await run(`matrix"${grid(33, 32)}" ${w}`, { limits: UNTRUSTED_LIMITS });
      expect(!used.ok && used.error.code, w).toBe("E_LIMIT_VALUE");
      expect(used.steps, w).toBeLessThan(50);
    }
  });

  test("an over-cap square matrix is refused by inv, pow and transpose within a few steps (untrusted)", async () => {
    const big = `matrix"${grid(33, 33)}"`;
    for (const w of ["matrix:inv", "-2 pow", "3 pow", "matrix:transpose", "matrix:det"]) {
      const r = await run(`${big} ${w}`, { limits: UNTRUSTED_LIMITS });
      expect(!r.ok && r.error.code, w).toBe("E_LIMIT_VALUE");
      expect(r.steps, w).toBeLessThan(50);
    }
  });

  test("abs of an exact complex number is its real modulus: a num in approx mode, E_RANGE in exact mode", async () => {
    const approx = await run('cplx"1+2i" abs', { options: { "math.mode": "approx" } });
    expect(stackText(approx)).toBe(`num:${Math.sqrt(5)}`);
    const exact = await run('cplx"1+2i" abs');
    expect(!exact.ok && exact.error.code).toBe("E_RANGE");
  });

  test("a hostile run is bounded by a handful of words: the literal text of a trusted 64x64 is accepted, 65x64 is E_SYNTAX", async () => {
    expect(stackText(await run(`matrix"${grid(64, 64)}" len`))).toBe("int:64");
    const r = await run(`matrix"${grid(65, 64)}" len`);
    expect(!r.ok && r.error.code).toBe("E_SYNTAX");
  });
});
