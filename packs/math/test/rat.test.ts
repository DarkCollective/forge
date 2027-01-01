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
 * The `rat` kind through a real runtime with the math pack loaded (MATH.md sections 5.3 to 5.7 and 6.1): the words
 * `rat:make`, `rat:ratio`, `rat:num`, `rat:den` and `rat:norm`, the literal, dispatch (T2 and the decline rule against
 * toy kinds), the pipeline options, equality and demotion, and limits and charge as the VM sees them. The oracle tests of
 * every method are in `src/kinds/rat/methods.test.ts`.
 */
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import { assembleRuntime } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import { ext, extText } from "@forge/lang";
import type { ForgeRuntime, Limits, RunResult, Value } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import { ratPayloadOf } from "../src/kinds/rat/payload.js";
import { createRng } from "./helpers/rng.js";
import { high, none, low, registerToyKinds } from "./helpers/toy-kinds.js";

const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url)).replace(
  /\/$/,
  "",
);

let rt: ForgeRuntime;
beforeAll(async () => {
  const loader = createPackLoader({
    core: createNodeProvider(coreRoot),
    packs: {
      math: {
        requires: [],
        vocabularies: ["rat", "cplx", "matrix", "math", "calc"],
        kinds: ["rat", "cplx", "matrix"],
        effects: [],
        load: () => import("../src/worker.js"),
      },
    },
  });
  rt = assembleRuntime(await loader.loadBundle("all", ["math"]));
  registerToyKinds();
});

interface RunOpts {
  readonly options?: Readonly<Record<string, string | number | boolean>>;
  readonly limits?: Partial<Limits>;
  readonly stack?: readonly Value[];
}

const text = (v: Value): string =>
  v.tag === "ext"
    ? `${v.kind}:${extText(v.kind, v.v)}`
    : v.tag === "list"
      ? `[${v.v.map(text).join(" ")}]`
      : `${v.tag}:${String(v.v)}`;

/** The stack of a run as `kind:text` items, or `error CODE`. */
async function stackOf(src: string, o: RunOpts = {}): Promise<string> {
  const r = await rt.run(src, o);
  return r.ok ? r.stack.map(text).join(" ") : `error ${r.error.code}`;
}

async function errorOf(src: string, o: RunOpts = {}): Promise<RunResult & { ok: false }> {
  const r = await rt.run(src, o);
  if (r.ok) throw new Error(`expected an error from ${src}, got ${r.stack.map(text).join(" ")}`);
  return r;
}

const rat = (n: bigint, d: bigint): Value => ext("rat", ratPayloadOf(n, d, 65_536));

describe("the literal", () => {
  test('rat"..." builds a rat and does not demote: rat"4/2" is the rat 2', async () => {
    expect(await stackOf('rat"1/3"')).toBe("rat:1/3");
    expect(await stackOf('rat"4/2"')).toBe("rat:2");
    expect(await stackOf('rat"4/2" ext-kind')).toBe("str:rat");
    expect(await stackOf('rat"-6/4" rat"0" rat"7"')).toBe("rat:-3/2 rat:0 rat:7");
  });

  test("a body the parser refuses is E_SYNTAX with the offset of the bad character", async () => {
    for (const [body, offset] of [
      ["1/0", 2],
      ["x", 0],
      ["1/", 2],
      ["1.5", 1],
    ] as const) {
      const r = await errorOf(`rat"${body}"`);
      expect(r.error.code).toBe("E_SYNTAX");
      expect(r.error.detail?.offset).toBe(offset);
    }
  });

  test("a rat of 20000 digits is E_LIMIT_VALUE, not a hang", async () => {
    const r = await errorOf(`rat"${"9".repeat(20_000)}"`);
    expect(["E_LIMIT_VALUE", "E_SYNTAX"]).toContain(r.error.code);
  });
});

describe("equality and demotion (MATH.md section 5.4)", () => {
  test('= between rat"2" and 2 is false, and rat:norm fixes it', async () => {
    expect(await stackOf('rat"2" 2 =')).toBe("bool:false");
    expect(await stackOf('rat"4/2" rat:norm 2 =')).toBe("bool:true");
    expect(await stackOf('rat"4/2" rat:norm')).toBe("int:2");
  });

  test("= between rats compares the lowest-terms parts", async () => {
    expect(await stackOf('rat"1/2" rat"2/4" =')).toBe("bool:true");
    expect(await stackOf('rat"1/2" rat"1/3" =')).toBe("bool:false");
    expect(await stackOf('rat"1/2" 0.5 =')).toBe("bool:false");
    expect(await stackOf('rat"1/2" rat"1/2" + 1 =')).toBe("bool:true");
  });

  test("every result demotes, a literal does not", async () => {
    expect(await stackOf('rat"1/2" rat"1/2" +')).toBe("int:1");
    expect(await stackOf('rat"3" rat"1" +')).toBe("int:4");
    expect(await stackOf('rat"3" neg')).toBe("int:-3");
    expect(await stackOf('rat"3" abs')).toBe("int:3");
    expect(await stackOf('rat"6/3" rat"2" max')).toBe("int:2");
    expect(await stackOf('rat"3"')).toBe("rat:3");
  });
});

describe("T2 of MATH.md section 5.7", () => {
  test("1/3 + 0.5 is a num; 1/3 + 1 is 4/3; 1/2 + 1/2 is the int 1", async () => {
    expect(await stackOf('rat"1/3" 0.5 +')).toBe(`num:${1 / 3 + 0.5}`);
    expect(await stackOf('rat"1/3" 1 +')).toBe("rat:4/3");
    expect(await stackOf('rat"1/2" rat"1/2" +')).toBe("int:1");
    expect(await stackOf('0.5 rat"1/3" +')).toBe(`num:${0.5 + 1 / 3}`);
    expect(await stackOf('1 rat"1/3" +')).toBe("rat:4/3");
  });

  test("the whole arithmetic and ordering through the language words, in both orders", async () => {
    expect(await stackOf('rat"1/2" 3 -')).toBe("rat:-5/2");
    expect(await stackOf('3 rat"1/2" -')).toBe("rat:5/2");
    expect(await stackOf('rat"2/3" rat"3/4" *')).toBe("rat:1/2");
    expect(await stackOf('1 rat"3" /')).toBe("rat:1/3");
    expect(await stackOf('rat"1/2" 0 /')).toBe("error E_DIV_ZERO");
    expect(await stackOf('rat"2/3" 3 pow')).toBe("rat:8/27");
    expect(await stackOf('rat"2/3" -2 pow')).toBe("rat:9/4");
    expect(await stackOf('rat"1/3" rat"1/2" <')).toBe("bool:true");
    expect(await stackOf('rat"1/3" 0.3333333333333333 >')).toBe("bool:true");
    expect(await stackOf('0.3333333333333333 rat"1/3" <')).toBe("bool:true");
    expect(await stackOf('1 rat"3/2" <')).toBe("bool:true");
    expect(await stackOf('rat"7/2" floor rat"7/2" ceil rat"7/2" round')).toBe("int:3 int:4 int:4");
    expect(await stackOf('rat"1/2" rat"1/3" min rat"1/2" rat"1/3" max')).toBe("rat:1/3 rat:1/2");
  });

  test("sort orders a list of rats by compare", async () => {
    const sorted = await stackOf('{ rat"1/2" rat"1/3" rat"3/4" rat"-1/5" } sort');
    const expected = await stackOf('{ rat"-1/5" rat"1/3" rat"1/2" rat"3/4" }');
    expect(sorted).toBe(expected);
    expect(sorted).not.toBe(await stackOf('{ rat"1/2" rat"1/3" rat"3/4" rat"-1/5" }'));
  });
});

describe("dispatch: the decline rule against other kinds (MATH.md section 5.3)", () => {
  test("a higher-ranked kind handles the operation, in either operand order", async () => {
    for (const word of ["+", "*"]) {
      const a = await rt.run(word, { stack: [rat(1n, 3n), high(2)] });
      const b = await rt.run(word, { stack: [high(2), rat(1n, 3n)] });
      for (const r of [a, b]) {
        expect(r.ok).toBe(true);
        if (r.ok) expect((r.stack[0] as { kind: string }).kind).toBe("tw-high");
      }
    }
  });

  test("a kind that rat cannot lift declines, so the other kind answers; if none does, E_TYPE", async () => {
    const a = await rt.run("+", { stack: [rat(1n, 3n), low(2)] });
    expect(a.ok && (a.stack[0] as { kind: string }).kind).toBe("tw-low");
    for (const stack of [
      [rat(1n, 3n), none(2)],
      [none(2), rat(1n, 3n)],
    ]) {
      const r = await errorOf("+", { stack });
      expect(r.error.code).toBe("E_TYPE");
      expect(r.error.detail?.word).toBe("+");
    }
  });

  test("a str, a list or a bool beside a rat is E_TYPE with the word", async () => {
    for (const other of ['"x"', "{ 1 2 }", "true"]) {
      for (const src of [`rat"1/2" ${other} +`, `${other} rat"1/2" *`, `rat"1/2" ${other} <`]) {
        const r = await errorOf(src);
        expect(r.error.code, src).toBe("E_TYPE");
      }
    }
  });

  test("len, nth, cat, slice and rev of a rat are E_TYPE", async () => {
    for (const src of ['rat"1/2" len', 'rat"1/2" 0 nth', 'rat"1/2" rat"1/2" cat', 'rat"1/2" rev']) {
      expect((await errorOf(src)).error.code, src).toBe("E_TYPE");
    }
  });
});

describe("options (MATH.md section 4.4)", () => {
  const modes: Array<Record<string, string | boolean>> = [
    {},
    { "math.mode": "approx" },
    { "math.angle": "deg" },
    { "math.complex": false },
  ];

  test("math.mode: sqrt of 2/1 is E_RANGE in exact mode and a num in approx mode; a perfect square is exact in both", async () => {
    expect(await stackOf('rat"1/2" sqrt')).toBe("error E_RANGE");
    expect(await stackOf('rat"1/2" sqrt', { options: { "math.mode": "approx" } })).toBe(
      `num:${Math.sqrt(0.5)}`,
    );
    expect(await stackOf('rat"1/4" sqrt', { options: { "math.mode": "approx" } })).toBe("rat:1/2");
    expect(await stackOf('rat"1/4" sqrt', { options: { "math.mode": "exact" } })).toBe("rat:1/2");
    expect(await stackOf('rat"1/2" sin', { options: { "math.mode": "approx" } })).toBe(
      `num:${Math.sin(0.5)}`,
    );
  });

  test('math.angle: rat"90" sin is 1 in degrees; in radians it has no exact result', async () => {
    expect(await stackOf('rat"90" sin', { options: { "math.angle": "deg" } })).toBe("int:1");
    expect(await stackOf('rat"90" sin')).toBe("error E_RANGE");
    expect(
      await stackOf('rat"90" sin', { options: { "math.angle": "rad", "math.mode": "approx" } }),
    ).toBe(`num:${Math.sin(90)}`);
  });

  test("math.complex: sqrt of a negative rat is E_RANGE when false, a cplx when true (M2.2)", async () => {
    expect(await stackOf('rat"-1/4" sqrt', { options: { "math.complex": false } })).toBe(
      "error E_RANGE",
    );
    expect(await stackOf('rat"-1/4" sqrt')).toBe("cplx:1/2i");
    expect(await stackOf('rat"-4" sqrt', { options: { "math.complex": true } })).toBe("cplx:2i");
    // A plain num or int never reaches the kind and stays core's E_RANGE.
    expect(await stackOf("-4 sqrt")).toBe("error E_RANGE");
    expect(await stackOf("-4 sqrt", { options: { "math.complex": true } })).toBe("error E_RANGE");
  });

  test("math.complex: ln, log2, log10, asin and acos outside the real domain", async () => {
    const approx = { "math.mode": "approx" } as const;
    // False keeps core's E_RANGE for each; the operand 0 is a pole and stays E_RANGE with true as well.
    for (const src of [
      'rat"-2" ln',
      'rat"-1/2" log2',
      'rat"-3" log10',
      'rat"3/2" asin',
      'rat"-2" acos',
    ]) {
      expect(await stackOf(src, { options: { "math.complex": false, ...approx } })).toBe(
        "error E_RANGE",
      );
    }
    expect(await stackOf('rat"0" ln', { options: approx })).toBe("error E_RANGE");
    // True with the default exact mode: no exact result (the imaginary part is a multiple of pi).
    const r = await errorOf('rat"-2" ln');
    expect(r.error.code).toBe("E_RANGE");
    expect((r.error.detail as { reason: string }).reason).toBe("no exact result");
    // True with approx: a cplx with num parts, the side above the cut.
    expect(await stackOf('rat"-1" ln', { options: approx })).toBe(`cplx:${Math.PI}i`);
  });

  test("no option changes what a core word does on plain numbers", async () => {
    const programs = [
      "2 sqrt",
      "-0.5 ln",
      "0.5 sin",
      "90 sin",
      "0 cos",
      "1 3 /",
      "2.5 round",
      "-3 abs",
      "2 0.5 fpow",
      "1 1 atan2",
      "-4 sqrt",
      "7 2 min 7 2 max",
      "1.5 2 pow",
      "3 2 pow",
      "0.1 0.2 +",
    ];
    for (const src of programs) {
      const base = await stackOf(src);
      for (const options of modes) expect(await stackOf(src, { options }), src).toBe(base);
      expect(
        await stackOf(src, {
          options: { "math.mode": "approx", "math.angle": "deg", "math.complex": false },
        }),
        src,
      ).toBe(base);
    }
  });
});

describe("the words (MATH.md section 6.1)", () => {
  test("rat:make builds n/d in lowest terms, demoted, with the sign on the numerator", async () => {
    expect(await stackOf("1 3 rat:make")).toBe("rat:1/3");
    expect(await stackOf("6 3 rat:make")).toBe("int:2");
    expect(await stackOf("6 -4 rat:make")).toBe("rat:-3/2");
    expect(await stackOf("-6 -4 rat:make")).toBe("rat:3/2");
    expect(await stackOf("0 5 rat:make")).toBe("int:0");
    expect(await stackOf("5 0 rat:make")).toBe("error E_DIV_ZERO");
    expect(await stackOf("0 0 rat:make")).toBe("error E_DIV_ZERO");
    expect(await stackOf("1.5 2 rat:make")).toBe("error E_COERCE");
    expect(await stackOf('"a" 2 rat:make')).toBe("error E_TYPE");
  });

  test("rat:make handles parts beyond 2^53 and agrees with the gcd, 80 seeded cases", async () => {
    const rng = createRng(61);
    for (let i = 0; i < 80; i++) {
      const n = rng.bigInt(300);
      const d = rng.bigUint(300) + 1n;
      const res = await rt.run(`${n} ${d} rat:make rat:num ${n} ${d} rat:make rat:den`);
      if (!res.ok) throw new Error(res.error.message);
      let x = n < 0n ? -n : n;
      let y = d;
      while (y !== 0n) [x, y] = [y, x % y];
      const g = x === 0n ? d : x;
      expect(res.stack.map(text), `${n}/${d}`).toEqual([`int:${n / g}`, `int:${d / g}`]);
    }
  });

  test("rat:ratio is the exact quotient of two exact numbers, demoted", async () => {
    expect(await stackOf("6 3 rat:ratio")).toBe("int:2");
    expect(await stackOf("1 3 rat:ratio")).toBe("rat:1/3");
    expect(await stackOf("-1 3 rat:ratio")).toBe("rat:-1/3");
    expect(await stackOf("1 -3 rat:ratio")).toBe("rat:-1/3");
    expect(await stackOf('rat"1/2" rat"1/4" rat:ratio')).toBe("int:2");
    expect(await stackOf('rat"1/2" 3 rat:ratio')).toBe("rat:1/6");
    expect(await stackOf('3 rat"1/2" rat:ratio')).toBe("int:6");
    expect(await stackOf('rat"3/2" rat"3/2" rat:ratio')).toBe("int:1");
    expect(await stackOf("0 5 rat:ratio")).toBe("int:0");
    expect(await stackOf("5 0 rat:ratio")).toBe("error E_DIV_ZERO");
    expect(await stackOf('1 rat"0" rat:ratio')).toBe("error E_DIV_ZERO");
    expect(await stackOf("1 3 rat:ratio 1 3 rat:ratio +")).toBe("rat:2/3");
  });

  test("rat:ratio refuses a num or a non-number with E_TYPE", async () => {
    expect(await stackOf("1.5 2 rat:ratio")).toBe("error E_TYPE");
    expect(await stackOf("2 0.5 rat:ratio")).toBe("error E_TYPE");
    expect(await stackOf('"x" 2 rat:ratio')).toBe("error E_TYPE");
  });

  test("rat:num and rat:den: parts of an int or a rat, E_TYPE for anything else", async () => {
    expect(await stackOf('rat"-7/2" rat:num rat"-7/2" rat:den')).toBe("int:-7 int:2");
    expect(await stackOf("5 rat:num 5 rat:den")).toBe("int:5 int:1");
    expect(await stackOf('rat"4/2" rat:num rat"4/2" rat:den')).toBe("int:2 int:1");
    expect(await stackOf("0 rat:num 0 rat:den")).toBe("int:0 int:1");
    expect(await stackOf("0.5 rat:num")).toBe("error E_TYPE");
    expect(await stackOf('"x" rat:den')).toBe("error E_TYPE");
    expect(await stackOf("{ 1 } rat:num")).toBe("error E_TYPE");
    const big = (1n << 200n) + 1n;
    expect(await stackOf(`${big} 3 rat:make rat:num`)).toBe(`int:${big}`);
  });

  test("rat:norm demotes a rat with d = 1 and passes everything else through unchanged", async () => {
    expect(await stackOf('rat"2" rat:norm')).toBe("int:2");
    expect(await stackOf('rat"1/2" rat:norm')).toBe("rat:1/2");
    expect(await stackOf("3 rat:norm")).toBe("int:3");
    expect(await stackOf("2.5 rat:norm")).toBe("num:2.5");
    expect(await stackOf('"x" rat:norm')).toBe("str:x");
    expect(await stackOf("{ 1 2 } rat:norm")).toBe(await stackOf("{ 1 2 }"));
  });
});

describe("charge and limits as the VM sees them", () => {
  const bigRat = (bits: bigint): Value => rat((1n << bits) + 1n, (1n << (bits - 1n)) + 3n);

  test("steps are deterministic and grow with the operands", async () => {
    const small = await rt.run("+", { stack: [rat(1n, 3n), rat(1n, 2n)] });
    const again = await rt.run("+", { stack: [rat(1n, 3n), rat(1n, 2n)] });
    const large = await rt.run("+", { stack: [bigRat(30_000n), bigRat(30_000n)] });
    expect(small.ok && again.ok && large.ok).toBe(true);
    if (small.ok && again.ok && large.ok) {
      expect(again.steps).toBe(small.steps);
      expect(large.steps).toBeGreaterThan(small.steps + 2000);
    }
  });

  test("a big operation under a small maxSteps is E_LIMIT_STEPS, not a long computation", async () => {
    const r = await errorOf("+", {
      stack: [bigRat(30_000n), bigRat(30_000n)],
      limits: { maxSteps: 1000 },
    });
    expect(r.error.code).toBe("E_LIMIT_STEPS");
    const ok = await rt.run("+", {
      stack: [rat(1n, 3n), rat(1n, 2n)],
      limits: { maxSteps: 1000 },
    });
    expect(ok.ok).toBe(true);
  });

  test("a result part over maxIntBits is E_LIMIT_VALUE", async () => {
    const r = await errorOf('rat"1/3" 41 pow', { limits: { maxIntBits: 64 } });
    expect(r.error.code).toBe("E_LIMIT_VALUE");
    expect(await stackOf('rat"1/3" 30 pow', { limits: { maxIntBits: 64 } })).toBe(
      `rat:1/${3n ** 30n}`,
    );
    expect(await stackOf("1 3 rat:make 1000000000000 pow")).toBe("error E_LIMIT_VALUE");
  });
});

describe("gradians", () => {
  const GRAD = { options: { "math.angle": "grad" } };

  test("the known angles are exact both ways, and 100/3 is an angle of 30 degrees", async () => {
    for (const [src, want] of [
      ['rat"100/3" sin', "rat:1/2"],
      ['rat"100" sin', "int:1"],
      ['rat"-700" sin', "int:1"],
      ['rat"50" tan', "int:1"],
      ['rat"1/2" asin', "rat:100/3"],
      ['rat"-1/2" acos', "rat:400/3"],
      ['rat"1" atan', "int:50"],
      ['rat"0" acos', "int:100"],
      ['rat"3" rat"-3" atan2', "int:150"],
      ["-5 math:arg", "int:200"],
      ["-5.0 math:arg", "num:200"],
      ['cplx"1-1i" math:arg', "int:-50"],
      ["3 300 cplx:polar", "cplx:-3i"],
      ["math:angle math:half-turn", "str:grad int:200"],
    ] as const)
      expect(await stackOf(src, GRAD), src).toBe(want);
    expect(await stackOf("math:half-turn")).toBe("int:0");
    expect(await stackOf('rat"100" tan', GRAD)).toBe("error E_RANGE");
    expect(await stackOf('rat"30" sin', GRAD)).toBe("error E_RANGE");
  });

  test("the others agree with the host's functions in radians", async () => {
    const o = { options: { ...GRAD.options, "math.mode": "approx" } };
    const value = async (src: string) => Number((await stackOf(src, o)).replace("num:", ""));
    for (const n of [7, 133, -41, 1234]) {
      expect(await value(`rat"${n}/9" sin`)).toBeCloseTo(Math.sin(((n / 9) * Math.PI) / 200), 13);
      expect(await value(`rat"${n}/9" atan`)).toBeCloseTo((Math.atan(n / 9) * 200) / Math.PI, 12);
    }
  });
});

describe("numbers near 1 and at the ends", () => {
  test("log1p keeps the digits that ln of 1 + u loses", async () => {
    for (const u of [1e-16, 1e-10, -3e-7, 0.001, 0.39, 0.41, -0.39, -0.9, 5, 1e300]) {
      const src = `${u
        .toExponential()
        .replace("e+", "e")
        .replace(/^(-?\d+)e/, "$1.0e")} math:log1p`;
      const got = Number((await stackOf(src)).replace("num:", ""));
      expect(Math.abs(got / Math.log1p(u) - 1), src).toBeLessThan(1e-15);
    }
    expect(await stackOf("-1.0 math:log1p")).toBe("error E_RANGE");
  });

  test("the largest and the smallest decimal", async () => {
    expect(await stackOf("math:largest math:smallest")).toBe(
      `num:${Number.MAX_VALUE} num:${Number.MIN_VALUE}`,
    );
  });
});
