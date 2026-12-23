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
/**
 * A register into an `ext{kind}` parameter (RECIPES.md sections 3.4 and 5.2): cases CR319 to CR326. The run cases
 * load the compiled text on a real runtime, with the `table` kind of `@forge/ops` and test kinds.
 */
import { definePrimitive, ForgeError, registerExtKind, valueHelpers } from "@forge/lang";
import type { ExtKind, RunResult } from "@forge/lang";
import { assembleRuntime, buildCatalogue } from "@forge/ops";
import { loadBundleNode } from "@forge/ops/node";
import { describe, expect, test } from "vitest";
import { compileRecipe } from "./compile.js";
import { canonicalRecipe } from "./normalise.js";
import { parseRecipeText } from "./text.js";
import type { CatalogueOpView, CatalogueView, Recipe } from "./types.js";

const { bytes } = valueHelpers;

const refused = () =>
  new ForgeError({ code: "E_COERCE", message: "refused", detail: { offset: 0 } });
const kind = (name: string, fromText?: (text: string) => unknown): void => {
  const k: ExtKind<unknown> = {
    kind: name,
    equals: (a, b) => JSON.stringify(a) === JSON.stringify(b),
    sizeOf: () => 64,
    toText: (p) => JSON.stringify(p),
    ...(fromText === undefined ? {} : { fromText }),
  };
  registerExtKind(k);
};
// Keeps the text it was given; refuses the text "no".
kind("cr-text", (text) => {
  if (text === "no") throw refused();
  return text;
});
// Reads a JSON list of lists, as a matrix kind would.
kind("cr-matrix", (text) => {
  const rows = JSON.parse(text) as unknown;
  if (!Array.isArray(rows) || !rows.every(Array.isArray)) throw refused();
  return rows;
});
// Has no text form, so only a value of the kind can reach a parameter of it.
kind("cr-opaque");

/** Words that take a parameter, and words that leave the values the registers hold. */
const WORDS = `
IN: cr
: text ( data:bytes t:ext{cr-text} -- str ) t ext>text ;
: str ( data:bytes s:str -- str ) s ;
: matrix ( data:bytes m:ext{cr-matrix} -- str ) m ext>text ;
: rows ( data:bytes t:ext{table} -- str ) t ext>text ;
: opaque ( data:bytes t:ext{cr-opaque} -- str ) t ext>text ;
: mark ( k:key -- bytes ) k ;
: leak ( data:bytes -- bytes ) "hunter2" str>bytes cr:mark ;
`;
const bundle = await loadBundleNode("all");
const base = buildCatalogue(assembleRuntime(bundle)) as unknown as CatalogueView;

const op = (qname: string, output: string, param?: { name: string; type: string; kind?: string }) =>
  ({
    qname,
    aliases: [],
    input: "bytes",
    output,
    params: param === undefined ? [] : [{ ...param, required: true, index: 1 }],
    hash: "ab".repeat(32),
    needsHardKill: false,
  }) as unknown as CatalogueOpView;
const ext = (qname: string, name: string, extKind: string) =>
  op(qname, "str", { name, type: "ext", kind: extKind });
const catalogue: CatalogueView = {
  version: base.version,
  ops: [
    ...base.ops,
    ext("cr:text", "t", "cr-text"),
    op("cr:str", "str", { name: "s", type: "str" }),
    ext("cr:matrix", "m", "cr-matrix"),
    ext("cr:rows", "t", "table"),
    ext("cr:opaque", "t", "cr-opaque"),
    op("cr:leak", "bytes"),
    op("cr:mk", "ext"),
  ],
};

/** Makes a value of the kind with no text form. */
const MK = definePrimitive("cr", "mk", "( data:bytes -- ext{cr-opaque} )", () => "held");

const TABLE = '{"columns":[{"name":"a","type":"int"}],"rows":[[1]]}';
const INPUT = '{"s":"abc","n":3,"l":[[1,2],[3,4]],"b":false,"o":{"a":true}}';

const register = (...steps: unknown[]) => ({ kind: "register", name: "r", steps });
const PARSE = { kind: "op", op: "value:from-json" };
const use = (opName: string, name: string, path?: string) => ({
  kind: "op",
  op: opName,
  params: { [name]: path === undefined ? { ref: "r" } : { ref: "r", path } },
});
const text = (path?: string) => use("cr:text", "t", path);

function compiled(steps: unknown[]): string {
  const out = compileRecipe({ forge: 1, steps }, catalogue, { pins: "ignore" });
  if (!out.ok) throw new Error(JSON.stringify(out.issues));
  return out.text;
}

function runText(fl: string, input: Uint8Array): Promise<RunResult> {
  const withMk = { ...bundle, primitives: [...bundle.primitives, MK] };
  const rt = assembleRuntime(withMk);
  rt.load(WORDS, { unit: "cr", scope: { current: "cr", using: [] } });
  rt.setCurrentVocab("bake");
  rt.setCurrentVocab("user");
  rt.load(fl, { unit: "recipe", scope: { current: "bake", using: [] } });
  return rt.call("bake:main", [bytes(input)]);
}
const utf8 = (s: string) => new TextEncoder().encode(s);
const run = (steps: unknown[], input: string | Uint8Array) =>
  runText(compiled(steps), typeof input === "string" ? utf8(input) : input);

async function textOf(result: Promise<RunResult>): Promise<string> {
  const r = await result;
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return (r.stack[r.stack.length - 1] as { v: string }).v;
}

/** The result of a run as a person compares it: the value, or the code of the error. */
async function outcome(result: Promise<RunResult>): Promise<string> {
  const r = await result;
  return r.ok ? `ok ${await textOf(Promise.resolve(r))}` : `error ${r.error.code}`;
}

describe("a register into an ext parameter, run (CR319 to CR323)", () => {
  const secret = register({ kind: "op", op: "cr:leak" });

  test.each([
    ["text", utf8("abc"), [register()]],
    ["nothing", utf8(""), [register()]],
    ["a byte order mark", utf8("\uFEFFabc"), [register()]],
    ["bytes that are not UTF-8", Uint8Array.of(0x61, 0xff), [register()]],
    ["secret bytes", utf8("abc"), [secret]],
  ])("CR319 %s: the same as into a str parameter", async (_name, input, before) => {
    const asStr = await outcome(run([...before, use("cr:str", "s")], input));
    expect(asStr).toMatch(/^(ok |error E_COERCE$)/);
    const asExt = await outcome(run([...before, text()], input));
    // The kind keeps the text, and its toText writes it as a JSON string.
    const expected = asStr.startsWith("ok ") ? `ok ${JSON.stringify(asStr.slice(3))}` : asStr;
    expect(asExt).toBe(expected);
  });

  test("CR319 secret bytes reach the parameter, and text the kind refuses is E_COERCE", async () => {
    expect(await textOf(run([secret, text()], ""))).toBe('"hunter2"');
    const bad = await run([register(), text()], "no");
    expect(!bad.ok && bad.error.code).toBe("E_COERCE");
    expect(await textOf(run([register(), use("cr:rows", "t")], TABLE))).toBe(TABLE);
    expect(await outcome(run([register(), use("cr:rows", "t")], "a,b\n1,2"))).toBe(
      "error E_COERCE",
    );
  });

  test("CR320 a path to a string is read as that text", async () => {
    expect(await textOf(run([register(PARSE), text("s")], INPUT))).toBe('"abc"');
  });

  test("CR321 a path to a number or a bool is read as its text", async () => {
    expect(await textOf(run([register(PARSE), text("n")], INPUT))).toBe('"3"');
    expect(await textOf(run([register(PARSE), text("b")], INPUT))).toBe('"false"');
  });

  test("CR322 a path to a list or a record is read as compact JSON", async () => {
    const matrix = use("cr:matrix", "m", "l");
    expect(await textOf(run([register(PARSE), matrix], INPUT))).toBe("[[1,2],[3,4]]");
    expect(await textOf(run([register(PARSE), text("o")], INPUT))).toBe('"{\\"a\\":true}"');
    // A register that holds the list itself, with no path.
    const list = { kind: "op", op: "value:from-json" };
    expect(await textOf(run([register(list), use("cr:matrix", "m")], "[[5]]"))).toBe("[[5]]");
  });

  test("CR323 an ext value passes as a value, not through its text", async () => {
    // cr-opaque has no fromText, so the value could not pass through a text.
    const mk = { kind: "op", op: "cr:mk" };
    const r = await run([register(mk), use("cr:opaque", "t")], "");
    expect(await textOf(Promise.resolve(r))).toBe('"held"');
    expect(r.ok && r.coercions.filter((c) => c.to === "ext")).toEqual([]);
  });
});

describe("the text form (CR324 to CR326)", () => {
  const parsed = (fl: string): unknown => {
    const back = parseRecipeText(fl, catalogue);
    if (!back.ok) throw new Error(JSON.stringify(back.issues));
    return back.recipe;
  };
  const cases: [string, unknown[], string][] = [
    ["without a path", [register(), text()], "$r recipe:as-param cr:text"],
    [
      "with a path",
      [register(PARSE), text("s")],
      '$r "s" "error" "" value:get recipe:as-param cr:text',
    ],
  ];

  test.each(cases)("CR324 %s: the group ends with recipe:as-param", (_name, steps, written) => {
    const fl = compiled(steps);
    expect(fl).toContain(`  ${written}\n`);
    const back = canonicalRecipe({ forge: 1, steps } as unknown as Recipe, catalogue);
    expect(JSON.stringify(parsed(fl))).toBe(JSON.stringify(back));
    expect(compiled((parsed(fl) as { steps: unknown[] }).steps)).toBe(fl);
  });

  test.each(cases)("CR325 %s: the old form gives the same JSON", (_name, steps, written) => {
    const fl = compiled(steps);
    const old = fl.replace(" recipe:as-param", "");
    expect(old).not.toContain("recipe:as-param");
    expect(JSON.stringify(parsed(old))).toBe(JSON.stringify(parsed(fl)));
    expect(compiled((parsed(old) as { steps: unknown[] }).steps)).toBe(fl);
    expect(fl).toContain(written);
  });

  test("CR326 the word belongs to a reference to an ext parameter only", () => {
    const str = compiled([register(), use("cr:str", "s")]);
    expect(str).toContain("  $r cr:str\n");
    const refused = (fl: string) => parseRecipeText(fl, catalogue).ok;
    expect(refused(str.replace("$r cr:str", "$r recipe:as-param cr:str"))).toBe(false);
    const path = compiled([register(PARSE), use("cr:str", "s", "s")]);
    expect(refused(path.replace("value:to-text", "recipe:as-param"))).toBe(false);
    const fl = compiled([register(), text()]);
    expect(refused(fl.replace("recipe:as-param", "value:to-text"))).toBe(false);
    expect(refused(fl.replace("$r recipe:as-param", '"a" recipe:as-param'))).toBe(false);
  });
});

describe("what the extra word changes (CR327)", () => {
  async function loaded(fl: string, input: string) {
    const withMk = { ...bundle, primitives: [...bundle.primitives, MK] };
    const rt = assembleRuntime(withMk);
    rt.load(WORDS, { unit: "cr", scope: { current: "cr", using: [] } });
    rt.setCurrentVocab("bake");
    rt.setCurrentVocab("user");
    rt.load(fl, { unit: "recipe", scope: { current: "bake", using: [] } });
    const entry = rt.lookup("bake:main");
    if (entry.kind !== "fl" || entry.code === null) throw new Error("not compiled");
    const lines = entry.code.positions.map((p) => p.line);
    return { lines, result: await rt.call("bake:main", [bytes(utf8(input))]) };
  }

  test("CR327 one more instruction on the op's own line, more VM steps, and nothing else", async () => {
    const steps = [register(), text()];
    const out = compileRecipe({ forge: 1, steps }, catalogue, { pins: "ignore" });
    if (!out.ok) throw new Error("not compiled");
    const old = out.text.replace(" recipe:as-param", "");
    // A str into the register, so that the old form runs too.
    const asStr = (fl: string) =>
      fl.replace("\n  ] recipe:peek", "\n    bytes>str\n  ] recipe:peek");
    const after = await loaded(asStr(out.text), "abc");
    const before = await loaded(asStr(old), "abc");

    // Lines, so the step map, breakpoints, pins and the attribution of errors stay: the call is inside the op line.
    expect(old.split("\n")).toHaveLength(out.text.split("\n").length);
    const opLine = after.lines[after.lines.length - 2] as number;
    const count = (lines: number[]) => lines.filter((l) => l === opLine).length;
    expect(count(after.lines)).toBe(count(before.lines) + 1);
    expect(after.lines.filter((l) => l !== opLine)).toEqual(
      before.lines.filter((l) => l !== opLine),
    );

    if (!after.result.ok || !before.result.ok) throw new Error("run failed");
    expect(after.result.stack).toEqual(before.result.stack);
    const coerced = (cs: readonly { from: string; to: string; word: string }[]) =>
      cs.map((c) => `${c.word} ${c.from} ${c.to}`);
    expect(coerced(after.result.coercions)).toEqual(coerced(before.result.coercions));
    expect(after.result.steps).toBeGreaterThan(before.result.steps);
    expect(after.result.steps - before.result.steps).toBeLessThanOrEqual(50);
  });
});
