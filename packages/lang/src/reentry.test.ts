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
 * Re-entry, pack verbs, `rank` and options (MATH.md sections 4.2, 4.4 and 4.5; work package M1.3). The cases of
 * LANGUAGE-0.3.md section 17.12 run in test/conformance; this file covers what a block cannot say: the exact depth
 * boundary, how the depth is restored, the step count of a call, candidate order of verbs, options and the
 * programmer errors.
 */
import { describe, expect, test } from "vitest";
import type { ForgeError } from "./errors.js";
import { ext, getExtKind, kindConformance, registerExtKind } from "./ext.js";
import type { ExtKind } from "./ext.js";
import { definePrimitive } from "./primitives.js";
import { createRuntime } from "./runtime.js";
import type {
  ForgeErrorShape,
  PrimitiveContext,
  PrimitiveDef,
  RunOptions,
  RunResult,
  Value,
} from "./types.js";
import { int, num, str } from "./values.js";

const text = (p: unknown, max: number): string => String(p).slice(0, max);
const base = { equals: (a: unknown, b: unknown) => a === b, sizeOf: () => 16, toText: text };

/** `rx-low` (rank 1): adds ints and `rx-low`s; declines a higher rank or no rank. Verb `tag`: "low". */
const low: ExtKind<number> = {
  ...base,
  kind: "rx-low",
  rank: 1,
  methods: {
    "+": ([a, b]) => {
      for (const x of [a, b] as Value[]) {
        if (x.tag === "ext" && (getExtKind(x.kind)?.rank ?? Infinity) > 1) return undefined;
      }
      const n = (a as Value).v as number;
      return ext("rx-low", Number(n) + Number(((b as Value).v as number) ?? 0));
    },
  },
  verbs: { tag: () => str("low"), both: () => str("low-first") },
};

/** `rx-high` (rank 2): lifts everything below it through `ctx.generic`. Verb `tag`: "high". */
const high: ExtKind<number> = {
  ...base,
  kind: "rx-high",
  rank: 2,
  methods: {
    "+": ([a, b], ctx) => {
      const [x, y] = [a, b] as [Value, Value];
      const v = (w: Value): Value =>
        w.tag === "ext" && w.kind === "rx-high" ? int(w.v as number) : w;
      return ext("rx-high", Number(ctx.generic("+", [v(x), v(y)]).v));
    },
  },
  verbs: { tag: () => str("high"), both: () => str("high-first") },
};

/** `rx-chain`: payload n; `+` with an int re-enters n times, so the nesting reaches n. */
const chain: ExtKind<number> = {
  ...base,
  kind: "rx-chain",
  methods: {
    "+": ([a, b], ctx) => {
      const n = (a as Value).v as number;
      if (n === 0) return int(0);
      return ctx.generic("+", [ext("rx-chain", n - 1), b as Value]);
    },
  },
};

/** `rx-nop`: no verbs, no methods. */
const nop: ExtKind<number> = { ...base, kind: "rx-nop" };

for (const k of [low, high, chain, nop]) registerExtKind(k);

let caught: unknown[] = [];

const prims = (): PrimitiveDef[] => [
  definePrimitive("rx", "low", "( n:int -- ext{rx-low} )", (n: unknown) => Number(n)),
  definePrimitive("rx", "high", "( n:int -- ext{rx-high} )", (n: unknown) => Number(n)),
  definePrimitive("rx", "chain", "( n:int -- ext{rx-chain} )", (n: unknown) => Number(n)),
  definePrimitive("rx", "nop", "( -- ext{rx-nop} )", () => 0),
  definePrimitive("rx", "gen", "( a:any b:any w:str -- any )", (a, b, w, ctx) =>
    (ctx as PrimitiveContext).generic(w as never, [a as Value, b as Value]),
  ),
  definePrimitive("rx", "gen1", "( a:any w:str -- any )", (a, w, ctx) =>
    (ctx as PrimitiveContext).generic(w as never, [a as Value]),
  ),
  definePrimitive("rx", "verb", "( a:any b:any n:str -- any )", (a, b, n, ctx) =>
    (ctx as PrimitiveContext).verb(n as string, [a as Value, b as Value]),
  ),
  definePrimitive("rx", "opt", "( k:str -- str )", (k, ctx) => {
    const v = (ctx as PrimitiveContext).option(k as string);
    return v === undefined ? "unset" : `${typeof v}:${String(v)}`;
  }),
  // Calls the chain twice from one primitive, catching the depth error of the first: the depth must be back at 0.
  definePrimitive("rx", "twice", "( n:int -- int )", (n, ctx) => {
    const c = ctx as PrimitiveContext;
    caught = [];
    try {
      c.generic("+", [ext("rx-chain", Number(n)), int(0)]);
    } catch (e) {
      caught.push((e as ForgeError).code);
    }
    c.generic("+", [ext("rx-chain", 31), int(0)]); // 1 + 31 = 32: the cap exactly
    return 1;
  }),
];
const rt = () => createRuntime({ primitives: prims() });
const run = (src: string, o?: RunOptions): Promise<RunResult> => rt().run(src, o);

async function ok(src: string, o?: RunOptions): Promise<RunResult & { ok: true }> {
  const r = await run(src, o);
  if (!r.ok) throw new Error(`${src}: ${r.error.code} ${r.error.message}`);
  return r;
}

async function fails(src: string, o?: RunOptions): Promise<ForgeErrorShape> {
  const r = await run(src, o);
  if (r.ok) throw new Error(`${src} should fail`);
  return r.error;
}

describe("rank and the decline rule", () => {
  test("rank is published on the kind and is optional", () => {
    expect(getExtKind("rx-low")?.rank).toBe(1);
    expect(getExtKind("rx-nop")?.rank).toBeUndefined();
    expect(getExtKind("table")?.rank).toBeUndefined();
  });

  test("the lower kind declines and the higher one lifts, in either order", async () => {
    expect((await ok("1 rx:low 2 rx:high + .")).output).toBe("3\n");
    expect((await ok("2 rx:high 1 rx:low + .")).output).toBe("3\n");
  });

  test("registerExtKind refuses a rank that is not a finite number and a verb that is not a function", () => {
    expect(() => registerExtKind({ ...base, kind: "rx-bad", rank: Number.NaN })).toThrow(TypeError);
    expect(() => registerExtKind({ ...base, kind: "rx-bad", verbs: { v: 1 as never } })).toThrow(
      TypeError,
    );
  });

  test("the toy kinds pass kindConformance", () => {
    expect(kindConformance(low as never, { small: 1, large: 99, other: 2 })).toEqual([]);
    expect(kindConformance(high as never, { small: 1, large: 99, other: 2 })).toEqual([]);
  });
});

describe("ctx.generic", () => {
  test("costs one step per call", async () => {
    // rx-high + calls generic once (and + of the low kind runs inside it): the run costs 1 more than a plain `+`.
    const one = await ok("1 rx:high 2 rx:high + drop");
    const zero = await ok("1 rx:high 2 rx:high drop drop");
    // The VM step of `+` is in both runs; the one re-entry charges 1, and the nested `+` of ints charges nothing.
    expect(one.steps - zero.steps).toBe(1);
  });

  test("with no ext operand it is the core word: same value, same error", async () => {
    expect((await ok('2 3 "+" rx:gen .')).output).toBe("5\n");
    expect((await ok('7 2 "/" rx:gen .')).output).toBe("3.5\n");
    expect((await ok('2.5 1 "+" rx:gen .')).output).toBe("3.5\n");
    const viaWord = await fails('"a" 1 +');
    const viaCtx = await fails('"a" 1 "+" rx:gen');
    expect(viaCtx.code).toBe(viaWord.code);
    const ln = await fails('-0.5 "ln" rx:gen1');
    expect(ln.code).toBe("E_RANGE");
    expect((await fails("-0.5 ln")).code).toBe("E_RANGE");
  });

  test("with no ext operand the core word keeps the maxIntBits limit", async () => {
    const e = await fails('1000 1000 "*" rx:gen', { limits: { maxIntBits: 16 } });
    const w = await fails("1000 1000 *", { limits: { maxIntBits: 16 } });
    expect(e.code).toBe(w.code);
  });

  test("a word that is not generic, or a wrong operand count, is a programmer error (E_PRIMITIVE)", async () => {
    expect((await fails('1 2 "dup" rx:gen')).code).toBe("E_PRIMITIVE");
    expect((await fails('1 "+" rx:gen1')).code).toBe("E_PRIMITIVE");
    expect((await fails('1 2 "nonsense" rx:gen')).message).toMatch(/not a generic word/);
  });

  test("when every candidate declines the error is E_TYPE", async () => {
    const e = await fails('1 rx:low rx:nop "+" rx:gen');
    expect(e.code).toBe("E_TYPE");
    expect(e.detail["word"]).toBe("+");
  });

  test("compare answers -1, 0, 1 for plain numbers, strings and a kind", async () => {
    expect(
      (await ok('1 2 "compare" rx:gen . 2 2 "compare" rx:gen . "b" "a" "compare" rx:gen .')).output,
    ).toBe("-1\n0\n1\n");
  });
});

describe("the depth cap", () => {
  test("32 nested calls pass and the 33rd is E_LIMIT_RETURN with detail.where generic", async () => {
    expect((await ok("32 rx:chain 0 +")).stack).toEqual([int(0)]);
    const e = await fails("33 rx:chain 0 +");
    expect(e.code).toBe("E_LIMIT_RETURN");
    expect(e.detail["where"]).toBe("generic");
  });

  test("it cannot be caught by try", async () => {
    expect((await fails("[ 40 rx:chain 0 + ] [ drop ] try")).code).toBe("E_LIMIT_RETURN");
  });

  test("the depth is restored after an error, so a primitive can call again", async () => {
    const r = await ok("40 rx:twice");
    expect(caught).toEqual(["E_LIMIT_RETURN"]);
    expect(r.stack).toEqual([int(1)]);
  });

  test("the depth is restored between runs of one runtime", async () => {
    const runtime = rt();
    expect((await runtime.run("40 rx:chain 0 +")).ok).toBe(false);
    expect((await runtime.run("32 rx:chain 0 +")).ok).toBe(true);
  });

  test("the limit is reached at the same step every run", async () => {
    const seen = new Set<number>();
    for (let i = 0; i < 5; i++) {
      const r = await run("40 rx:chain 0 +");
      expect(r.ok).toBe(false);
      seen.add(r.steps);
    }
    expect(seen.size).toBe(1);
  });
});

describe("a method that calls generic in a loop", () => {
  const spinner: ExtKind<number> = {
    ...base,
    kind: "rx-spin",
    methods: {
      "+": (_a, ctx) => {
        for (;;) ctx.generic("+", [int(1), int(1)]);
      },
    },
  };
  registerExtKind(spinner);
  const withSpin = (): ReturnType<typeof createRuntime> =>
    createRuntime({
      primitives: [definePrimitive("rx", "spin", "( -- ext{rx-spin} )", () => 0)],
    });

  test("is stopped by maxSteps, at the same step every run", async () => {
    const steps = new Set<number>();
    for (let i = 0; i < 4; i++) {
      const r = await withSpin().run("rx:spin 1 +", { limits: { maxSteps: 5000 } });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe("E_LIMIT_STEPS");
      steps.add(r.steps);
    }
    expect(steps.size).toBe(1);
  });
});

describe("ctx.verb", () => {
  test("dispatches to the kind of the first ext operand, then the other kind", async () => {
    expect((await ok('1 rx:low 2 rx:high "tag" rx:verb .')).output).toBe("low\n");
    expect((await ok('2 rx:high 1 rx:low "tag" rx:verb .')).output).toBe("high\n");
    expect((await ok('2 rx:high 1 "both" rx:verb .')).output).toBe("high-first\n");
  });

  test("a kind that has no such verb declines and the next candidate answers", async () => {
    expect((await ok('rx:nop 1 rx:low "tag" rx:verb .')).output).toBe("low\n");
  });

  test("verb names are own properties: inherited names do not answer", async () => {
    const e = await fails('1 rx:low 2 rx:low "toString" rx:verb');
    expect(e.code).toBe("E_TYPE");
    expect(e.detail["where"]).toBe("verb");
  });

  test("no ext operand, or every candidate declining, is E_TYPE with the verb as detail.word", async () => {
    for (const src of ['1 2 "tag" rx:verb', 'rx:nop rx:nop "tag" rx:verb']) {
      const e = await fails(src);
      expect(e.code).toBe("E_TYPE");
      expect(e.detail["word"]).toBe("tag");
      expect(e.detail["where"]).toBe("verb");
    }
  });

  test("a verb's result is checked like a method's", async () => {
    registerExtKind({
      ...base,
      kind: "rx-liar",
      verbs: { v: () => ({ tag: "ext", kind: "nope", v: 1 }) as Value },
    });
    const r = await createRuntime({
      primitives: [
        definePrimitive("rx", "liar", "( -- ext{rx-liar} )", () => 0),
        ...prims().filter((d) => d.name === "verb"),
      ],
    }).run('rx:liar 1 "v" rx:verb');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("E_TYPE");
  });
});

describe("ctx.option", () => {
  test("returns the run's options, and undefined when unset", async () => {
    const o: RunOptions = {
      options: { "math.mode": "approx", "math.digits": 12, "math.complex": false },
    };
    expect(
      (await ok('"math.mode" rx:opt . "math.digits" rx:opt . "math.complex" rx:opt .', o)).output,
    ).toBe("string:approx\nnumber:12\nboolean:false\n");
    expect((await ok('"math.mode" rx:opt .')).output).toBe("unset\n");
    expect((await ok('"math.nope" rx:opt .', o)).output).toBe("unset\n");
  });

  test("an inherited name is not an option", async () => {
    expect((await ok('"a.constructor" rx:opt .', { options: {} })).output).toBe("unset\n");
  });

  test("a key that is not <pack-id>.<name> is a programmer error", async () => {
    for (const k of ["mode", "Math.mode", "math.", ".mode", "math.Mode", ""]) {
      expect((await fails(`"${k}" rx:opt`)).code).toBe("E_PRIMITIVE");
    }
  });

  test("options change nothing for plain numbers", async () => {
    const o: RunOptions = { options: { "math.mode": "approx", "math.angle": "deg" } };
    const src = "2 sqrt . -1 1 + . 7 2 / . 1 2 < .";
    expect((await ok(src, o)).output).toBe((await ok(src)).output);
    expect((await fails("-0.5 ln", o)).code).toBe("E_RANGE");
  });
});

describe("the context of a hand-built call", () => {
  test("num and int results of ctx.generic keep their tags", async () => {
    expect((await ok('1 2.5 "+" rx:gen')).stack).toEqual([num(3.5)]);
  });
});
