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
 * Generic dispatch (LANGUAGE-0.3.md section 5, work package L10). The conformance blocks C431 to
 * C445 run in test/conformance; this file covers what a block cannot say: the candidate order, the
 * checks on a method's result, metering through `ctx.charge`, `sort-by`, the metadata flag and the
 * promise that plain operands run the old path with the same values and errors.
 */
import { describe, expect, test } from "vitest";
import { ForgeError } from "./errors.js";
import { ext, registerExtKind } from "./ext.js";
import type { ExtKind } from "./ext.js";
import { GENERIC_WORDS } from "./meta.js";
import { callPrimitive, definePrimitive, primitiveEffect } from "./primitives.js";
import { createRuntime } from "./runtime.js";
import type { PrimitiveContext, PrimitiveDef, RunResult, Value } from "./types.js";
import { CORE_PRIMITIVES } from "./vocab/core.js";
import { DEFAULT_LIMITS } from "./types.js";
import { coerceTracked, int, list, num, repr, str } from "./values.js";

const text = (p: unknown, max: number): string => String(p).slice(0, max);

/** Kind `gx-a`: adds numbers to its payload, declines everything else. */
const kindA: ExtKind<number> = {
  kind: "gx-a",
  equals: (a, b) => a === b,
  sizeOf: () => 16,
  toText: text,
  methods: {
    "+": ([x, y]) => {
      const a = x as Value;
      const b = y as Value;
      if (a.tag === "ext" && b.tag === "int") return ext("gx-a", (a.v as number) + Number(b.v));
      if (a.tag === "ext" && b.tag === "ext" && b.kind === "gx-a") {
        return ext("gx-a", (a.v as number) + (b.v as number));
      }
      return undefined;
    },
    compare: ([x, y]) => {
      const a = x as Value;
      const b = y as Value;
      if (a.tag === "ext" && b.tag === "ext" && b.kind === "gx-a") {
        return int(Math.sign((a.v as number) - (b.v as number)));
      }
      return undefined;
    },
    neg: ([x]) => ext("gx-a", -((x as Value).v as number)),
    len: () => int(7),
    rev: ([x]) => x as Value,
    cat: ([x, y]) => ((x as Value).tag === "ext" ? (y as Value) : (x as Value)),
    slice: ([x]) => x as Value,
    nth: ([x]) => x as Value,
  },
};

/** Kind `gx-b`: answers `+` with a plain `str`, whatever the other operand is. */
const kindB: ExtKind<number> = {
  kind: "gx-b",
  equals: (a, b) => a === b,
  sizeOf: () => 16,
  toText: text,
  methods: { "+": () => str("from-b"), "*": () => num(2.5) },
};

/** Kind `gx-bad`: every method returns something the checks must refuse. */
const kindBad: ExtKind<number> = {
  kind: "gx-bad",
  equals: () => true,
  sizeOf: () => 16,
  toText: text,
  methods: {
    "+": () => ({ tag: "ext", kind: "gx-ghost", v: 1 }) as Value,
    "-": () => ({ tag: "nonsense", v: 1 }) as unknown as Value,
    compare: () => int(5),
    "*": () => {
      throw new ForgeError({ code: "E_RANGE", message: "too big", detail: {} });
    },
    "/": () => {
      throw new Error("method blew up");
    },
    len: () => str("not an int"),
  },
};

/** Kind `gx-heavy`: its `+` charges steps. */
const kindHeavy: ExtKind<number> = {
  kind: "gx-heavy",
  equals: () => true,
  sizeOf: () => 16,
  toText: text,
  methods: {
    "+": (args, ctx) => {
      ctx.charge(1000);
      return args[0] as Value;
    },
  },
};

for (const k of [kindA, kindB, kindBad, kindHeavy]) registerExtKind(k);

const prims = (): PrimitiveDef[] => [
  definePrimitive("gx", "a", "( n:int -- ext{gx-a} )", (n: unknown) => Number(n)),
  definePrimitive("gx", "b", "( -- ext{gx-b} )", () => 0),
  definePrimitive("gx", "bad", "( -- ext{gx-bad} )", () => 0),
  definePrimitive("gx", "heavy", "( -- ext{gx-heavy} )", () => 0),
];
const rt = () => createRuntime({ primitives: prims() });
const run = (src: string): Promise<RunResult> => rt().run(src);

async function ok(src: string): Promise<string> {
  const r = await run(src);
  if (!r.ok) throw new Error(`${src}: ${r.error.code} ${r.error.message}`);
  return r.output;
}

async function fails(src: string) {
  const r = await run(src);
  if (r.ok) throw new Error(`${src} should fail`);
  return r.error;
}

describe("dispatch order (section 5.3)", () => {
  test("the first ext operand answers, deepest first", async () => {
    expect(await ok("1 gx:a 2 + .")).toBe("3\n");
    expect(await ok("1 gx:a 2 gx:a + .")).toBe("3\n");
  });

  test("a plain operand on the left leaves the ext on the right to answer", async () => {
    // gx-a declines `int ext`, and no other kind is present: E_TYPE
    const e = await fails("2 1 gx:a +");
    expect(e.code).toBe("E_TYPE");
    expect(e.detail).toMatchObject({ expected: "number", actual: "ext{gx-a}", word: "+" });
  });

  test("when the first kind declines, the other operand's kind is tried", async () => {
    // gx-a declines `gx-a gx-b`; gx-b answers with a str
    expect(await ok("1 gx:a gx:b + .")).toBe("from-b\n");
    // the order is by operand position, not by kind name: gx-b first answers first
    expect(await ok("gx:b 1 gx:a + .")).toBe("from-b\n");
  });

  test("a kind with no method for the word is skipped; the next one answers", async () => {
    expect(await ok("1 gx:a gx:b * .")).toBe("2.5\n");
  });

  test("a method result of any tag is allowed", async () => {
    expect(await ok('gx:b 1 + "!" cat .')).toBe("from-b!\n");
  });

  test("the error names the first ext operand and its position", async () => {
    const e = await fails("1 gx:b -");
    expect(e.code).toBe("E_TYPE");
    expect(e.detail).toMatchObject({ expected: "number", actual: "ext{gx-b}", param: 1 });
    expect(e.word).toBe("core:-");
  });

  test("pow says int, as its slot does", async () => {
    const e = await fails("1 gx:a 2 pow");
    expect(e.detail).toMatchObject({ expected: "int", actual: "ext{gx-a}" });
  });
});

describe("the closed list (section 5.2)", () => {
  test("div, mod and the bitwise words never dispatch", async () => {
    for (const w of ["div", "mod", "gcd", "band", "bor", "shl", "invmod"]) {
      const e = await fails(`1 gx:a 2 ${w}`);
      expect(e.code, w).toBe("E_TYPE");
      expect(e.detail, w).toMatchObject({ expected: "int" });
    }
  });

  test("nth and slice dispatch on the first operand only; an ext index is the slot's E_TYPE", async () => {
    const e = await fails("{ 1 2 } 1 gx:a nth");
    expect(e.code).toBe("E_TYPE");
    expect(e.detail).toMatchObject({ expected: "int", actual: "ext{gx-a}" });
    expect(await ok('1 gx:a 0 nth drop 1 gx:a 0 1 slice drop "ok" .')).toBe("ok\n");
  });

  test("structure words: len, rev and cat", async () => {
    expect(await ok("1 gx:a len .")).toBe("7\n");
    expect(await ok("1 gx:a { 1 2 } cat len .")).toBe("2\n");
    // a plain, non-sequence first operand with an ext second one: the method answers (it is a kind's call)
    expect(await ok('1 gx:a rev drop "ok" .')).toBe("ok\n");
  });

  test("ordering words go through compare and give a bool", async () => {
    expect(await ok("1 gx:a 2 gx:a < . 1 gx:a 2 gx:a >= . 3 gx:a 3 gx:a <= .")).toBe(
      "true\nfalse\ntrue\n",
    );
    const e = await fails("1 gx:a 5 <");
    expect(e.code).toBe("E_TYPE");
    expect(e.detail).toMatchObject({ expected: "number, str or bytes", actual: "ext{gx-a}" });
    const f = await fails("5 1 gx:a <");
    expect(f.detail).toMatchObject({ expected: "number", actual: "ext{gx-a}", param: 1 });
  });
});

describe("a method's result (section 5.3)", () => {
  test("an ext result of an unregistered kind is E_TYPE with where = result", async () => {
    const e = await fails("gx:bad 1 +");
    expect(e.code).toBe("E_TYPE");
    expect(e.detail).toMatchObject({ where: "result", reason: "unregistered", kind: "gx-ghost" });
  });

  test("a result that is not a value is E_TYPE with where = result", async () => {
    const e = await fails("gx:bad 1 -");
    expect(e.code).toBe("E_TYPE");
    expect(e.detail).toMatchObject({ where: "result" });
  });

  test("compare must give -1, 0 or 1", async () => {
    const e = await fails("gx:bad gx:bad <");
    expect(e.code).toBe("E_TYPE");
    expect(e.detail).toMatchObject({ where: "result", actual: "5" });
  });

  test("len must give an int", async () => {
    const e = await fails("gx:bad len");
    expect(e.code).toBe("E_TYPE");
    expect(e.detail).toMatchObject({ where: "result", expected: "int", actual: "str" });
  });

  test("a ForgeError of a method passes through with the word; another throw is E_PRIMITIVE", async () => {
    const r = await fails("gx:bad 2 *");
    expect(r.code).toBe("E_RANGE");
    expect(r.word).toBe("core:*");
    const x = await fails("gx:bad 2 /");
    expect(x.code).toBe("E_PRIMITIVE");
    expect(x.message).toContain("method blew up");
  });

  test("a result is metered: a value over maxValueBytes is E_LIMIT_VALUE", async () => {
    const r = await rt().run("gx:b 1 +", { limits: { maxValueBytes: 4 } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("E_LIMIT_VALUE");
  });

  test("ctx.charge in a method adds steps, and maxSteps stops it", async () => {
    const a = await run("gx:heavy gx:heavy +");
    const b = await run("gx:heavy gx:heavy drop");
    expect(a.ok && b.ok).toBe(true);
    expect(a.steps - b.steps).toBe(1000);
    const c = await rt().run("gx:heavy gx:heavy +", { limits: { maxSteps: 100 } });
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.error.code).toBe("E_LIMIT_STEPS");
  });
});

describe("sort and sort-by on ext keys (section 4.5)", () => {
  test("sort orders same-kind ext values by compare", async () => {
    const r = await run("{ 3 gx:a 1 gx:a 2 gx:a } sort");
    expect(r.ok && repr(r.stack[0] as Value)).toBe("{ <ext gx-a 1> <ext gx-a 2> <ext gx-a 3> }");
  });

  test("sort-by with ext keys orders by compare and is stable", async () => {
    const r = await run('{ "ccc" "a" "bb" } [ len gx:a ] sort-by');
    expect(r.ok && repr(r.stack[0] as Value)).toBe('{ "a" "bb" "ccc" }');
    const s = await run('{ "c" "a" "b" "d" } [ drop 0 gx:a ] sort-by');
    expect(s.ok && repr(s.stack[0] as Value)).toBe('{ "c" "a" "b" "d" }');
  });

  test("a mixture of ext and plain keys, kinds that differ, or a kind with no compare are E_TYPE", async () => {
    for (const src of [
      "{ 1 gx:a 2 } sort",
      "{ 2 1 gx:a } sort",
      "{ 1 gx:a gx:b } sort",
      "{ gx:b gx:b } sort",
      "{ gx:b } [ ] sort-by",
    ]) {
      const e = await fails(src);
      expect(e.code, src).toBe("E_TYPE");
    }
  });

  test("a list of a single ext value sorts to itself", async () => {
    const r = await run("{ 1 gx:a } sort");
    expect(r.ok && repr(r.stack[0] as Value)).toBe("{ <ext gx-a 1> }");
  });
});

describe("metadata (section 5.1)", () => {
  test("only the generic words carry generic: true, and their header text is unchanged", () => {
    const r = rt();
    const generic = new Set(Object.keys(GENERIC_WORDS));
    expect(generic.size).toBe(37);
    for (const def of CORE_PRIMITIVES) {
      const meta = r.meta(`core:${def.name}`);
      if (generic.has(def.name)) {
        expect(meta.generic, def.name).toBe(true);
        expect(meta.doc, def.name).toContain("Generic");
      } else {
        expect("generic" in meta, def.name).toBe(false);
      }
    }
    expect(r.meta("core:+").effect.text).toBe("( number number -- number )");
    expect(r.meta("core:<").effect.text).toBe("( any any -- bool )");
  });

  test("a word of the user's vocabulary with a generic name is not generic", async () => {
    const r = rt();
    r.load(": len2 ( x:any -- int ) drop 0 ;");
    expect("generic" in r.meta("user:len2")).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// Plain numbers are untouched
// ---------------------------------------------------------------------------------------------

/** A seeded generator (mulberry32), so a failure replays. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const POOL: readonly Value[] = [
  int(0),
  int(1),
  int(-1),
  int(7),
  int(-12),
  int(255),
  int(2 ** 40),
  int(2n ** 70n),
  int(-(2n ** 90n)),
  num(0),
  num(-0),
  num(0.5),
  num(-2.5),
  num(3),
  num(1e300),
  num(1e-300),
  num(100),
  str(""),
  str("abc"),
  str("é𝄞"),
  { tag: "bool", v: true },
  list([int(1), int(2), int(3)]),
  list([]),
  { tag: "bytes", v: new Uint8Array([1, 2, 3]) },
];

function generate(r: () => number): Value {
  const pick = (): Value => POOL[Math.floor(r() * POOL.length)] as Value;
  if (r() < 0.25) return num((r() - 0.5) * 2 ** Math.floor(r() * 60));
  if (r() < 0.25) return int(Math.floor((r() - 0.5) * 2 ** Math.floor(r() * 53)));
  return pick();
}

/** What the old path gives for the same operands: the slot checks, then the primitive's own function. */
function reference(
  def: PrimitiveDef,
  args: readonly Value[],
): { ok: true; v: Value[] } | { ok: false; code: string } {
  const effect = primitiveEffect(def);
  if (effect === undefined) throw new Error("not registered");
  const ctx: PrimitiveContext = {
    limits: DEFAULT_LIMITS,
    charge: () => undefined,
  } as unknown as PrimitiveContext;
  try {
    const bound = args.map((a, i) => {
      const slot = effect.inputs[i];
      if (slot === undefined) throw new Error("slot");
      return slot.type === "any" ? a : coerceTracked(a, slot.type, slot.name ?? i, slot.kind).value;
    });
    return { ok: true, v: callPrimitive(def, bound, ctx) as Value[] };
  } catch (e) {
    return { ok: false, code: (e as ForgeError).code };
  }
}

describe("plain operands run the old path (section 5.1)", () => {
  test("results and error codes equal the primitive's own, for every generic word", async () => {
    const r = rt();
    const rand = prng(20261221);
    const shown = (v: Value): string => `${v.tag}:${Object.is(v.v, -0) ? "-0" : repr(v)}`;
    let cases = 0;
    let errors = 0;
    for (const name of Object.keys(GENERIC_WORDS)) {
      const def = CORE_PRIMITIVES.find((d) => d.name === name) as PrimitiveDef;
      const arity = (primitiveEffect(def) as { inputs: readonly unknown[] }).inputs.length;
      for (let i = 0; i < 150; i++) {
        const args = Array.from({ length: arity }, () => generate(rand));
        const want = reference(def, args);
        const got = await r.run(`core:${name}`, { stack: args });
        cases++;
        if (want.ok) {
          expect(got.ok, `${name} ${args.map(shown)}`).toBe(true);
          if (got.ok) {
            expect(got.stack.map(shown), `${name} ${args.map(shown)}`).toEqual(want.v.map(shown));
          }
        } else {
          errors++;
          expect(got.ok, `${name} ${args.map(shown)}`).toBe(false);
          if (!got.ok) expect(got.error.code, `${name} ${args.map(shown)}`).toBe(want.code);
        }
      }
    }
    expect(cases).toBe(37 * 150);
    expect(errors).toBeGreaterThan(500);
  });

  test("the step count of a generic word is one, as before", async () => {
    const a = await run("1 2 +");
    const b = await run("1 2 swap");
    expect(a.ok && b.ok).toBe(true);
    expect(a.steps).toBe(b.steps);
  });
});
