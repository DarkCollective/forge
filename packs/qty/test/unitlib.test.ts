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
 * The words of the `unitlib` vocabulary through a real runtime with the math and qty packs loaded (MATH.md section 7.3):
 * `unitlib:parse`, `merge`, `base`, `hash`, `unit`, `dimension`, `factor`, `pi-power` and `offset`, the literal, the
 * errors as the VM reports them (code, message, offset) and the charge of a merge.
 */
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import { assembleRuntime } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import { extText } from "@forge/lang";
import type { ForgeRuntime, Limits, RunResult, Value } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";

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
        load: () => import("@forge/pack-math/worker"),
      },
      qty: {
        requires: ["math"],
        vocabularies: ["qty", "unitlib", "quantity"],
        kinds: ["qty", "unitlib"],
        effects: [],
        load: () => import("../src/worker.js"),
      },
    },
  });
  rt = assembleRuntime(await loader.loadBundle("all", ["math", "qty"]));
});

const text = (v: Value): string =>
  v.tag === "ext"
    ? `${v.kind}:${extText(v.kind, v.v)}`
    : v.tag === "list"
      ? `[${v.v.map(text).join(" ")}]`
      : `${v.tag}:${String(v.v)}`;

async function stackOf(src: string, limits?: Partial<Limits>): Promise<string> {
  const r = await rt.run(src, limits === undefined ? {} : { limits });
  return r.ok ? r.stack.map(text).join(" ") : `error ${r.error.code}: ${r.error.message}`;
}
async function errorOf(src: string, limits?: Partial<Limits>): Promise<RunResult & { ok: false }> {
  const r = await rt.run(src, limits === undefined ? {} : { limits });
  if (r.ok) throw new Error(`expected an error from ${src}, got ${r.stack.map(text).join(" ")}`);
  return r;
}

const FT = "[unit]\nft = 0.3048[m]\nm = 1[@L] {prefix}\n";

describe("the words", () => {
  test("unitlib:parse reads text, coerces, and gives the canonical text back", async () => {
    expect(await stackOf(`"${FT.replaceAll("\n", "\\n")}" unitlib:parse`)).toBe(
      "ext:unitlib:[unit]\nft = 0.3048[m]\nm = 1[@L] {prefix}\n".replace("ext:", ""),
    );
    expect(await stackOf('"" unitlib:parse ext-kind')).toBe("str:unitlib");
  });

  test('the literal unitlib"..." is a library, and = compares by meaning of the canonical text', async () => {
    expect(await stackOf('unitlib"[unit]\\nft = 0.3048[m]\\n" ext-kind')).toBe("str:unitlib");
    expect(
      await stackOf(
        'unitlib"[unit]\\nft = 0.3048[m]\\nyd = 0.9144[m]\\n" unitlib"# c\\n[unit]\\nyd = 0.9144 [ m ]\\nft = 3048/10000[m]\\n" =',
      ),
    ).toBe("bool:true");
    expect(
      await stackOf('unitlib"[unit]\\nft = 0.3048[m]\\n" unitlib"[unit]\\nft = 0.3049[m]\\n" ='),
    ).toBe("bool:false");
  });

  test("unitlib:base, hash, unit, dimension, factor, pi-power, offset", async () => {
    expect(await stackOf('unitlib:base "ft" unitlib:factor')).toBe("rat:381/1250");
    expect(await stackOf('unitlib:base "g" unitlib:factor')).toBe("rat:1/1000");
    expect(await stackOf('unitlib:base "N" unitlib:factor')).toBe("int:1");
    expect(await stackOf('unitlib:base "mi" unitlib:factor')).toBe("rat:201168/125");
    expect(await stackOf('unitlib:base "m*kg/s^2" unitlib:unit')).toBe("str:kg*m/s^2");
    expect(await stackOf('unitlib:base "J/(kg*K)" unitlib:dimension')).toBe("str:L^2 T^-2 Th^-1");
    expect(await stackOf('unitlib:base "kg" unitlib:dimension')).toBe("str:M");
    expect(await stackOf('unitlib:base "rad/s" unitlib:dimension')).toBe("str:T^-1");
    expect(await stackOf('unitlib:base "1" unitlib:dimension')).toBe("str:1");
    expect(await stackOf('unitlib:base "deg" unitlib:pi-power')).toBe("int:1");
    expect(await stackOf('unitlib:base "deg/grad" unitlib:pi-power')).toBe("int:0");
    expect(await stackOf('unitlib:base "deg/grad" unitlib:factor')).toBe("rat:10/9");
    expect(await stackOf('unitlib:base "pc" unitlib:pi-power')).toBe("int:-1");
    expect(await stackOf('unitlib:base "degC" unitlib:offset')).toBe("rat:5463/20");
    expect(await stackOf('unitlib:base "degF" unitlib:offset')).toBe("rat:45967/180");
    expect(await stackOf('unitlib:base "m" unitlib:offset')).toBe("int:0");
    expect(await stackOf('unitlib:base "degF" unitlib:factor')).toBe("rat:5/9");
    const h = await rt.run("unitlib:base unitlib:hash");
    expect(h.ok && h.stack[0]?.tag === "str" && /^[0-9a-f]{64}$/.test(String(h.stack[0].v))).toBe(
      true,
    );
  });

  test("unitlib:factor of an angle unit with a power of pi is E_RANGE, and the text says where to look", async () => {
    const e = await errorOf('unitlib:base "deg" unitlib:factor');
    expect(e.error.code).toBe("E_RANGE");
    expect(e.error.message).toMatch(/power of pi/);
    expect(await stackOf('unitlib:base "turn/deg" unitlib:factor')).toBe("int:360");
  });

  test("unitlib:merge merges, with a user library of furlongs, and the result resolves the new unit", async () => {
    const src = `"[unit]\\nfurlong = 201.168[m]\\n" unitlib:parse unitlib:base swap unitlib:merge "furlong" unitlib:factor`;
    expect(await stackOf(src)).toBe("rat:25146/125");
    // the arguments are in the order a b: b's entries win where they mean the same
    expect(
      await stackOf(
        `unitlib:base "[unit]\\nft = 12[in]\\nin = 0.0254[m]\\nm = 1[@L]\\n" unitlib:parse unitlib:merge "ft" unitlib:factor`,
      ),
    ).toBe("rat:381/1250");
    // text is coerced at the typed slots
    expect(
      await stackOf(`"[unit]\\nx = 2[m]\\n" "[unit]\\ny = 3[m]\\n" unitlib:merge ext-kind`),
    ).toBe("str:unitlib");
  });

  test("a conflict is E_RANGE with the symbol and both definitions", async () => {
    const e = await errorOf(
      `unitlib:base "[unit]\\nft = 0.3049[m]\\n" unitlib:parse unitlib:merge`,
    );
    expect(e.error.code).toBe("E_RANGE");
    expect(e.error.detail).toMatchObject({
      reason: "conflict",
      symbol: "ft",
      left: "0.3048[m]",
      right: "0.3049[m]",
    });
    expect(e.error.message).toMatch(/'ft' is defined differently/);
  });

  test("a text that is not a library is E_COERCE with the offset of the first wrong character", async () => {
    const e = await errorOf(`"[unit]\\nft = 1[m\\n" unitlib:parse`);
    expect(e.error.code).toBe("E_COERCE");
    expect(e.error.detail).toMatchObject({ offset: 15, kind: "unitlib" });
    const lit = await errorOf('unitlib"[unit]\\nft = 1[m\\n"');
    expect(["E_SYNTAX", "E_COERCE"]).toContain(lit.error.code);
  });

  test("unknown units, text errors, wrong operands", async () => {
    const u = await errorOf('unitlib:base "m/fathom" unitlib:factor');
    expect(u.error.code).toBe("E_RANGE");
    expect(u.error.detail).toMatchObject({ reason: "unknown unit", symbol: "fathom" });
    const s = await errorOf('unitlib:base "m/(s" unitlib:unit');
    expect(s.error.code).toBe("E_COERCE");
    expect(s.error.detail).toMatchObject({ offset: 4 });
    expect((await errorOf('42 "m" unitlib:unit')).error.code).toBe("E_TYPE");
    expect((await errorOf("1 unitlib:hash")).error.code).toMatch(/E_COERCE|E_TYPE/);
  });

  test("a literal over 64 KiB is refused at compile time, and a parameter text over it at the call", async () => {
    const big = `# ${"x".repeat(65_540)}`;
    const e = await errorOf(`unitlib"${big}"`);
    expect(e.error.code).toMatch(/E_LIMIT_VALUE|E_SYNTAX|E_LEX/);
    const f = await errorOf(`"${big}" unitlib:parse`);
    expect(f.error.code).toBe("E_LIMIT_VALUE");
  });

  test("a merge is charged: a tight step limit stops a merge of the base with itself", async () => {
    expect(await stackOf("unitlib:base unitlib:base unitlib:merge ext-kind")).toBe("str:unitlib");
    const e = await errorOf("unitlib:base unitlib:base unitlib:merge", { maxSteps: 50 });
    expect(e.error.code).toBe("E_LIMIT_STEPS");
  });

  test("unitlib is not a number: math words decline it (E_TYPE)", async () => {
    const e = await errorOf("unitlib:base unitlib:base +");
    expect(e.error.code).toBe("E_TYPE");
    expect((await errorOf("unitlib:base 1 +")).error.code).toBe("E_TYPE");
  });
});
