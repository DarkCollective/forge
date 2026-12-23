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
 * RECIPES.md section 12.1 and 12.2 (the parts that belong to ops): the container words of the internal
 * `recipe` vocabulary and the compiled-unit layout, run on a real runtime. The compiler itself is
 * @forge/recipe; these tests load the compiled text the spec gives.
 */
import { valueHelpers } from "@forge/lang";
import type { ForgeRuntime, RunResult, Value } from "@forge/lang";
import { describe, expect, test } from "vitest";
import { assembleRuntime } from "./bundle.js";
import { buildCatalogue } from "./catalogue.js";
import { provideInputHost } from "./input-host.js";
import { loadBundleNode } from "./sources-node.js";

const { bytes } = valueHelpers;
const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

/** Loads a compiled recipe unit into the internal `bake` vocabulary, as the Baker does. */
function loadUnit(rt: ForgeRuntime, text: string): void {
  rt.setCurrentVocab("bake");
  rt.setCurrentVocab("user");
  rt.load(text, { unit: "recipe", scope: { current: "bake", using: [] } });
}

async function bake(text: string, input: Uint8Array): Promise<RunResult> {
  const rt = assembleRuntime(await loadBundleNode("all"));
  loadUnit(rt, text);
  return rt.call("bake:main", [bytes(input)]);
}

function unit(body: string): string {
  return `\\ forge-recipe 1\n: main ( bytes -- any )\n  ${body}\n;\n`;
}

function top(r: RunResult): Value {
  if (!r.ok) throw r.error;
  return r.stack[r.stack.length - 1] as Value;
}

describe("12.1 the Gate recipe", () => {
  const GATE = unit('"standard" base64:decode\n  13 classical:rot\n  "none" "lower" hex:encode');

  test("bakes the Gate input to the Gate output", async () => {
    const r = await bake(GATE, ascii("VXJ5eWIsIEpiZXlxIQ=="));
    expect(top(r)).toEqual({ tag: "str", v: "48656c6c6f2c20576f726c6421" });
    expect(r.stack).toHaveLength(1);
  });

  test("the compiled word has the documented ranges", async () => {
    const rt = assembleRuntime(await loadBundleNode("all"));
    loadUnit(rt, GATE);
    const entry = rt.lookup("bake:main");
    if (entry.kind !== "fl" || entry.code === null) throw new Error("not compiled");
    const ops = entry.code.code.map((i) =>
      i.op === "prim" || i.op === "call" ? `${i.op} ${i.entry.qname}` : i.op,
    );
    expect(ops).toEqual([
      "lit",
      "call base64:decode",
      "lit",
      "call classical:rot",
      "lit",
      "lit",
      "call hex:encode",
      "ret",
    ]);
    expect(entry.code.positions.map((p) => p.line)).toEqual([3, 3, 4, 4, 5, 5, 5, 6]);
  });
});

describe("12.1 container words", () => {
  const REPLACE = (from: string, to: string) => `"${from}" "${to}" "" regex:replace`;

  test("recipe:section runs the body only on the matches", async () => {
    const text = unit(`recipe:as-bytes "[a-c]+" "" "utf8" [ ${REPLACE("b", "X")} ] recipe:section`);
    const r = await bake(text, ascii("abc-def-cab"));
    expect(top(r)).toEqual({ tag: "bytes", v: ascii("aXc-def-caX") });
  });

  test("recipe:section reads latin1 data and leaves invalid UTF-8 outside the matches", async () => {
    const text = unit(
      `recipe:as-bytes "[a-c]+" "" "latin1" [ ${REPLACE("b", "X")} ] recipe:section`,
    );
    const r = await bake(text, Uint8Array.of(0xff, 0x61, 0x62, 0xfe));
    expect(top(r)).toEqual({ tag: "bytes", v: Uint8Array.of(0xff, 0x61, 0x58, 0xfe) });
  });

  test("recipe:section skips empty matches and passes through when nothing matches", async () => {
    const calls = unit(`recipe:as-bytes "x*" "" "utf8" [ ${REPLACE("a", "b")} ] recipe:section`);
    expect(top(await bake(calls, ascii("aaa")))).toEqual({ tag: "bytes", v: ascii("aaa") });
  });

  test("recipe:section with invalid UTF-8 is E_COERCE", async () => {
    const text = unit(`recipe:as-bytes "a" "" "utf8" [ ] recipe:section`);
    const r = await bake(text, Uint8Array.of(0xff));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("E_COERCE");
  });

  test("recipe:settle stops when the result equals its input", async () => {
    const text = unit(`recipe:as-bytes 10 [ ${REPLACE("aa", "a")} ] recipe:settle`);
    expect(top(await bake(text, ascii("aaaaaaaa")))).toEqual({ tag: "bytes", v: ascii("a") });
  });

  test("recipe:settle stops at the cap", async () => {
    const text = unit(`recipe:as-bytes 2 [ ${REPLACE("aa", "a")} ] recipe:settle`);
    expect(top(await bake(text, ascii("aaaaaaaa")))).toEqual({ tag: "bytes", v: ascii("aa") });
  });

  test("recipe:settle with a cap of 1 runs the body once", async () => {
    const text = unit(`recipe:as-bytes 1 [ ${REPLACE("aa", "a")} ] recipe:settle`);
    expect(top(await bake(text, ascii("aaaaaaaa")))).toEqual({ tag: "bytes", v: ascii("aaaa") });
    expect(top(await bake(text, ascii("b")))).toEqual({ tag: "bytes", v: ascii("b") });
  });

  test("recipe:repeat runs the body n times", async () => {
    const text = unit(`recipe:as-bytes 3 [ ${REPLACE("aa", "a")} ] recipe:repeat`);
    expect(top(await bake(text, ascii("aaaaaaaa")))).toEqual({ tag: "bytes", v: ascii("a") });
  });

  test("recipe:branch takes then when the test passes (and returns what the branch returns)", async () => {
    const text = unit(
      `recipe:as-bytes [ "^a" "" "utf8" recipe:matches ] [ ${REPLACE("b", "B")} ] [ ] recipe:branch`,
    );
    expect(top(await bake(text, ascii("abc")))).toEqual({ tag: "str", v: "aBc" });
  });

  test("recipe:branch takes else otherwise", async () => {
    const text = unit(
      `recipe:as-bytes [ "^a" "" "utf8" recipe:matches ] [ ${REPLACE("b", "B")} ] [ ] recipe:branch`,
    );
    expect(top(await bake(text, ascii("xbc")))).toEqual({ tag: "bytes", v: ascii("xbc") });
  });

  test("recipe:matches reads latin1 data", async () => {
    const text = unit(`recipe:as-bytes [ "^ÿ" "" "latin1" recipe:matches ] [ ] [ ] recipe:branch`);
    const r = await bake(text, Uint8Array.of(0xff));
    expect(top(r)).toEqual({ tag: "bytes", v: Uint8Array.of(0xff) });
  });

  test("fork: the second piece is not UTF-8, so text:upper fails with E_COERCE (12.1 and 12.6)", async () => {
    const text = unit('hex:decode\n  recipe:as-bytes "\\n" "\\n" [\n    text:upper\n  ] fork');
    const r = await bake(text, ascii("610a62ff0a63"));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("E_COERCE");
      expect(r.error.word).toBe("text:upper");
      expect(r.error.frames).toEqual([
        { word: "bake:main", ip: 5 },
        { word: "bake:main", ip: 7 },
        { word: "<console>", ip: 0 },
      ]);
    }
  });

  test("12.6: a str input to text:upper is coerced and recorded", async () => {
    const text = unit("hex:decode\n  text:upper");
    const r = await bake(text, ascii("6162"));
    expect(top(r)).toEqual({ tag: "str", v: "AB" });
    expect(r.coercions.map((c) => [c.word, c.from, c.to])).toEqual([
      ["text:upper", "bytes", "str"],
    ]);
  });

  test("as-bytes rejects a value that is neither bytes nor str", async () => {
    const rt = assembleRuntime(await loadBundleNode("all"));
    const r = await rt.call("recipe:as-bytes", [{ tag: "int", v: 1 }]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("E_TYPE");
  });

  test("as-param makes bytes str, data text, and leaves str and ext values alone", async () => {
    const rt = assembleRuntime(await loadBundleNode("all"));
    const call = (v: unknown) => rt.call("recipe:as-param", [v as never]);
    const asParam = async (v: unknown) => top(await call(v));
    expect(await asParam(bytes(ascii("abc")))).toEqual({ tag: "str", v: "abc" });
    const bad = await call(bytes(Uint8Array.of(0x61, 0xff)));
    expect(!bad.ok && bad.error.code).toBe("E_COERCE");
    expect(await asParam({ tag: "int", v: 7 })).toEqual({ tag: "str", v: "7" });
    const list = top(await rt.call("value:from-json", [{ tag: "str", v: "[[1]]" }]));
    expect(await asParam(list)).toEqual({ tag: "str", v: "[[1]]" });
    const str = { tag: "str", v: "x" };
    expect(await asParam(str)).toEqual(str);
    const table = top(
      await rt.call("table:from-records", [
        top(await rt.call("value:from-json", [{ tag: "str", v: '[{"a":1}]' }])),
      ]),
    );
    expect(await asParam(table)).toEqual(table);
  });

  test("as-data writes int, num, bool, record and list as compact JSON and leaves every other value alone", async () => {
    const rt = assembleRuntime(await loadBundleNode("all"));
    const asData = async (v: unknown) => top(await rt.call("recipe:as-data", [v as never]));
    expect(await asData({ tag: "int", v: 7 })).toEqual({ tag: "str", v: "7" });
    expect(await asData({ tag: "bool", v: true })).toEqual({ tag: "str", v: "true" });
    const num = top(await rt.call("value:from-json", [{ tag: "str", v: "2.5" }]));
    expect(await asData(num)).toEqual({ tag: "str", v: "2.5" });
    const rec = top(
      await rt.call("value:from-json", [{ tag: "str", v: '{ "a": [1, 2], "b": null }' }]),
    );
    expect(await asData(rec)).toEqual({ tag: "str", v: '{"a":[1,2],"b":null}' });
    const list = top(await rt.call("value:from-json", [{ tag: "str", v: '[1, "x"]' }]));
    expect(await asData(list)).toEqual({ tag: "str", v: '[1,"x"]' });
    const nul = top(await rt.call("value:from-json", [{ tag: "str", v: "null" }]));
    expect(await asData(nul)).toEqual({ tag: "str", v: "null" });
    // the same text as value:to-text, so a reference path and this word agree (RECIPES.md R36, R37)
    const same: [string, string][] = [
      ["100.0", "100.0"],
      ["-0.0", "-0.0"],
      ["1e21", "1e+21"],
      ["12", "12"],
      ["true", "true"],
      ['{"a": 100.0, "b": [1.5, 2]}', '{"a":100.0,"b":[1.5,2]}'],
    ];
    for (const [json, want] of same) {
      const v = top(await rt.call("value:from-json", [{ tag: "str", v: json }]));
      expect(await asData(v)).toEqual({ tag: "str", v: want });
      expect(top(await rt.call("value:to-text", [v as never]))).toEqual({ tag: "str", v: want });
    }
    // text and binary data are never read as text
    expect(await asData({ tag: "str", v: "hé" })).toEqual({ tag: "str", v: "hé" });
    const bin = { tag: "bytes", v: Uint8Array.of(0xff, 0x00, 0xfe) };
    expect(await asData(bin)).toEqual(bin);
  });

  test("the literal helpers", async () => {
    const rt = assembleRuntime(await loadBundleNode("all"));
    const latin = await rt.call("recipe:latin1", [{ tag: "str", v: "hé" }]);
    expect(top(latin)).toEqual({ tag: "bytes", v: Uint8Array.of(0x68, 0xe9) });
    const b64 = await rt.call("recipe:base64", [{ tag: "str", v: "3q2+7w==" }]);
    expect(top(b64)).toEqual({ tag: "bytes", v: Uint8Array.of(0xde, 0xad, 0xbe, 0xef) });
  });
});

describe("12.2 a recipe that uses every step kind", () => {
  const TEXT = [
    "\\ forge-recipe 1",
    '\\ name "Demo"',
    ": main ( bytes -- any )",
    '  "standard" base64:decode',
    '  \\ # "split into lines"',
    '  recipe:as-bytes "\\n" #[ 0a ] [',
    "    13 classical:rot  \\ @break",
    '    \\ ~ text:upper  \\ @note="off for now"',
    "  ] fork",
    '  recipe:as-bytes "[a-z]+" "i" "utf8" [',
    "    text:reverse",
    "  ] recipe:section",
    '  recipe:as-bytes [ "^o" "" "utf8" recipe:matches ] [',
    "    text:lower",
    "  ] [",
    "  ] recipe:branch",
    "  recipe:as-bytes 100 [",
    '    "aa" "a" "" regex:replace',
    "  ] recipe:settle",
    '  "space" "lower" hex:encode',
    ";",
    "",
  ].join("\n");

  test("bakes to the documented output", async () => {
    const r = await bake(TEXT, ascii("VXJ5eWIKSmJleXE="));
    expect(top(r)).toEqual({ tag: "str", v: "6f 6c 6c 65 68 0a 64 6c 72 6f 77" });
  });

  test("the loaded word has 44 instructions and the documented ranges", async () => {
    const rt = assembleRuntime(await loadBundleNode("all"));
    loadUnit(rt, TEXT);
    const entry = rt.lookup("bake:main");
    if (entry.kind !== "fl" || entry.code === null) throw new Error("not compiled");
    const { code, positions } = entry.code;
    expect(code).toHaveLength(44);
    expect(code[43]?.op).toBe("ret");

    // resolveStepIps (RECIPES 5.5): the first instruction at or after a line, and after a line
    const startIp = (line: number) => positions.findIndex((p) => p.line >= line);
    const endIp = (line: number) => {
      const i = positions.findIndex((p) => p.line > line);
      return i < 0 ? code.length : i;
    };
    const steps: [string, number, number, number, number][] = [
      ["/steps/0", 4, 4, 0, 2],
      ["/steps/2", 6, 9, 2, 10],
      ["/steps/2/steps/0", 7, 7, 6, 8],
      ["/steps/3", 10, 12, 10, 18],
      ["/steps/3/steps/0", 11, 11, 15, 16],
      ["/steps/4", 13, 16, 18, 31],
      ["/steps/4/then/0", 14, 14, 26, 27],
      ["/steps/5", 17, 19, 31, 40],
      ["/steps/5/steps/0", 18, 18, 34, 38],
      ["/steps/6", 20, 20, 40, 43],
    ];
    for (const [path, first, last, from, to] of steps) {
      expect([path, startIp(first), endIp(last)]).toEqual([path, from, to]);
    }
  });
});

describe("recipe vocabulary is internal", () => {
  test("none of its words, nor bake:main, is in the catalogue", async () => {
    const rt = assembleRuntime(await loadBundleNode("all"));
    loadUnit(rt, unit("13 classical:rot"));
    const names = buildCatalogue(rt).ops.map((op) => op.qname);
    expect(names.some((n) => n.startsWith("recipe:") || n.startsWith("bake:"))).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// RECIPES-1.1.md (WP 6.35): the internal word `recipe:peek` and the compiled forms that the proposal
// relies on. The recipe compiler is not changed yet, so each case's compiled FL text (section 6, the
// `@text` of the case) is loaded and run as it is, on the shipped bundle.

const hexBytes = (hex: string): Uint8Array =>
  Uint8Array.from(hex.match(/../g) ?? [], (h) => Number.parseInt(h, 16));

/** The FL text of a `recipe-proposed` case, as written in the proposal. */
const CR119 = String.raw`\ forge-recipe 1
: main ( bytes -- any )
  [
    0 16 false bytes-slice:take
  ] recipe:peek :> $iv
  [
    16 32 false bytes-slice:take
  ] recipe:peek :> $key
  0 48 false bytes-slice:remove
  $key $iv "CBC" "pkcs7" #[ ] aes:decrypt
;
`;

const CR120 = String.raw`\ forge-recipe 1
: main ( bytes -- any )
  hex:decode
  recipe:as-bytes dup "^a" "" "utf8" recipe:matches [
    "none" "upper" hex:encode
    core:exit
  ] [
  ] if
  text:reverse
;
`;

const CR121 = String.raw`\ forge-recipe 1
: main ( bytes -- any )
  hex:decode
  recipe:as-bytes dup "^a" "" "utf8" recipe:matches [
    recipe:as-bytes dup "b$" "" "utf8" recipe:matches [
      "none" "upper" hex:encode
      core:exit
    ] [
    ] if
    text:upper
  ] [
  ] if
  recipe:as-bytes [ "z" "" "utf8" recipe:matches ] [
    text:lower
  ] [
  ] recipe:branch
  "none" "lower" hex:encode
;
`;

const CR123 = String.raw`\ forge-recipe 1
: main ( bytes -- any )
  recipe:as-bytes "\n" #[ 0a ] [
    [
      0 2 false bytes-slice:take
    ] recipe:peek :> $pat
    0 3 false bytes-slice:remove
    $pat "-" "" regex:replace
  ] fork
;
`;

const CR128 = String.raw`\ forge-recipe 1
: main ( bytes -- any )
  [
    "a" "string" false search:count
  ] recipe:peek :> $n
  $n classical:rot
;
`;

const CR136 = String.raw`\ forge-recipe 1
: main ( bytes -- any )
  hex:decode
  core:exit
  text:upper
;
`;

describe("RECIPES-1.1 (WP 6.35): recipe:peek", () => {
  test("recipe:peek is internal: not a catalogue op, with a doc string", async () => {
    const rt = assembleRuntime(await loadBundleNode("all"));
    const names = buildCatalogue(rt).ops.map((op) => op.qname);
    expect(names).not.toContain("recipe:peek");
    expect(rt.meta("recipe:peek").doc).toMatch(/copy of the data/);
  });

  test("peek leaves the data and pushes what the body leaves", async () => {
    const r = await bake(
      unit("recipe:as-bytes [ 0 1 false bytes-slice:take ] recipe:peek swap drop"),
      ascii("abc"),
    );
    expect(top(r)).toEqual({ tag: "bytes", v: ascii("a") });
    expect(r.stack).toHaveLength(1);
  });
});

describe("RECIPES-1.1 CR119 to CR123: the compiled texts load", () => {
  test("CR119 recipe M compiles to registers and locals, and loads (the first two registers and the decrypt)", async () => {
    const rt = assembleRuntime(await loadBundleNode("all"));
    loadUnit(rt, CR119);
    const entry = rt.lookup("bake:main");
    if (entry.kind !== "fl" || entry.code === null) throw new Error("not compiled");
    // The proposal: 27 instructions, ret at 26.
    expect(entry.code.code).toHaveLength(27);
    expect(entry.code.code[26]?.op).toBe("ret");
  });

  test("CR120 an if that contains a return loads, and the word has 15 instructions (ret at 14)", async () => {
    const rt = assembleRuntime(await loadBundleNode("all"));
    loadUnit(rt, CR120);
    const entry = rt.lookup("bake:main");
    if (entry.kind !== "fl" || entry.code === null) throw new Error("not compiled");
    expect(entry.code.code).toHaveLength(15);
    expect(entry.code.code[14]?.op).toBe("ret");
  });

  test("CR121 nested ifs with a return load", async () => {
    const rt = assembleRuntime(await loadBundleNode("all"));
    expect(() => loadUnit(rt, CR121)).not.toThrow();
  });

  test("CR123 a register inside a fork child, and a $name as a regex parameter, load", async () => {
    const rt = assembleRuntime(await loadBundleNode("all"));
    expect(() => loadUnit(rt, CR123)).not.toThrow();
  });
});

describe("RECIPES-1.1 CR131 to CR136: the compiled texts bake to the stated outputs", () => {
  test("CR131 recipe M decrypts the blob built with aes:encrypt (a $name local works)", async () => {
    const input = hexBytes(
      "a0a1a2a3a4a5a6a7a8a9aaabacadaeaf" +
        "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f" +
        "6f498b8b870a0d8175f26312b99705c8",
    );
    const r = await bake(CR119, input);
    expect(top(r)).toEqual({ tag: "bytes", v: hexBytes("61747461636b206174206461776e") });
    expect(new TextDecoder().decode(hexBytes("61747461636b206174206461776e"))).toBe(
      "attack at dawn",
    );
  });

  test("CR132 a register supplies an int parameter (banana: three a, so rot 3)", async () => {
    const r = await bake(CR128, ascii("banana"));
    expect(top(r)).toEqual({ tag: "bytes", v: hexBytes("656471647164") });
  });

  test("CR134 a register per fork piece, as a regex parameter", async () => {
    const r = await bake(CR123, ascii("ab:xxabxx\ncd:yycdyy"));
    expect(top(r)).toEqual({ tag: "bytes", v: hexBytes("78782d78780a79792d7979") });
  });

  test("CR135 return taken and not taken (the recipe of CR120)", async () => {
    expect(top(await bake(CR120, ascii("6162")))).toEqual({ tag: "str", v: "6162" });
    expect(top(await bake(CR120, ascii("6362")))).toEqual({ tag: "str", v: "bc" });
  });

  test("CR135 nested return, taken from the inner if and not taken (the recipe of CR121)", async () => {
    expect(top(await bake(CR121, ascii("6162")))).toEqual({ tag: "str", v: "6162" });
    expect(top(await bake(CR121, ascii("6161")))).toEqual({ tag: "str", v: "4141" });
    expect(top(await bake(CR121, ascii("6263")))).toEqual({ tag: "str", v: "6263" });
  });

  test("CR136 return at the root skips what follows and keeps the tag of the data", async () => {
    const r = await bake(CR136, ascii("6162"));
    expect(top(r)).toEqual({ tag: "bytes", v: ascii("ab") });
    expect(r.stack).toHaveLength(1);
  });
});

describe("RECIPES-1.1 section 2.7 facts the proposal relies on", () => {
  test("a register bound inside a quotation is not visible after it (E_UNDEFINED at load)", async () => {
    const outside = unit(
      "[ 0 2 false bytes-slice:take :> $inner $inner ] recipe:peek :> $outer\n  $inner",
    );
    const rt = assembleRuntime(await loadBundleNode("all"));
    let code: unknown = null;
    try {
      loadUnit(rt, outside);
    } catch (e) {
      code = (e as { code?: unknown }).code;
    }
    expect(code).toBe("E_UNDEFINED");
  });

  test("the same text with the inner name used inside the quotation loads and bakes", async () => {
    const inside = unit(
      "[ 0 2 false bytes-slice:take :> $inner $inner ] recipe:peek :> $outer\n  $outer nip",
    );
    expect(top(await bake(inside, ascii("abc")))).toEqual({ tag: "bytes", v: ascii("ab") });
  });

  test("a nested lowered if whose return is taken leaves the word with the data on the stack", async () => {
    const r = await bake(CR121, ascii("6162"));
    expect(r.ok).toBe(true);
    expect(r.stack).toHaveLength(1);
  });
});

/*
 * RECIPES-1.2.md section 6.1 (RW3): the compiled forms of a slot step, run on a real runtime. The two fixture ops of
 * section 15 are defined here with the core word `cat`: `fx:cat` is binary (`slot: "right"`) and `fx:then` is
 * base-and-step (`slot: "step"`). The texts are the ones `compileRecipe` gives (packages/recipe/src/slots-compile.test.ts
 * compiles the recipes and compares them with these, written out by hand).
 */
async function bakeFixture(text: string, input: string): Promise<RunResult> {
  const rt = assembleRuntime(await loadBundleNode("all"));
  rt.setCurrentVocab("fx");
  rt.load(
    ": cat ( str right:str -- str ) right core:cat ;\n: then ( str step:str -- str ) step core:cat ;\n",
    { unit: "fixture", scope: { current: "fx", using: [] } },
  );
  loadUnit(rt, text);
  return rt.call("bake:main", [bytes(ascii(input))]);
}

const SLOT_UNIT = (body: string) => `\\ forge-recipe 1\n: main ( bytes -- any )\n${body}\n;\n`;

describe("RECIPES-1.2 CR232 to CR235 and CR260 (run): slot steps", () => {
  const LEFT = ["  text:upper", "  [", "    text:lower", "  ] recipe:peek"];
  const RIGHT = ["  text:upper", "  [", "    text:lower", "  ] recipe:peek swap"];
  const NONE = [...RIGHT, "  [", "    text:reverse", "  ] recipe:peek nip"];

  test("CR232 pipe left: the data and the lane's result, in that order", async () => {
    const r = await bakeFixture(SLOT_UNIT([...LEFT, "  fx:cat"].join("\n")), "Ab");
    expect(top(r)).toEqual({ tag: "str", v: "ABab" });
    expect(r.stack).toHaveLength(1);
  });

  test("CR233 pipe right: swap puts the lane first", async () => {
    const r = await bakeFixture(SLOT_UNIT([...RIGHT, "  fx:cat"].join("\n")), "Ab");
    expect(top(r)).toEqual({ tag: "str", v: "abAB" });
    expect(r.stack).toHaveLength(1);
  });

  test("CR234 no pipe: swap and nip leave the two lanes, and the data above is dropped", async () => {
    const r = await bakeFixture(SLOT_UNIT([...NONE, "  fx:cat"].join("\n")), "Ab");
    expect(top(r)).toEqual({ tag: "str", v: "abBA" });
    expect(r.stack).toHaveLength(1);
  });

  test("CR235 a register above the step is read in a lane; a register defined in a lane works", async () => {
    const above = SLOT_UNIT(
      [
        "  [",
        "    text:lower",
        "  ] recipe:peek :> $q",
        "  text:upper",
        "  [",
        '    "^.*$" $q "" regex:replace',
        "  ] recipe:peek",
        "  fx:cat",
      ].join("\n"),
    );
    expect(top(await bakeFixture(above, "Ab"))).toEqual({ tag: "str", v: "ABab" });
    const inside = SLOT_UNIT(
      [
        "  text:upper",
        "  [",
        "    [",
        "      text:reverse",
        "    ] recipe:peek :> $r",
        '    "^.*$" $r "" regex:replace',
        "  ] recipe:peek swap",
        "  fx:cat",
      ].join("\n"),
    );
    expect(top(await bakeFixture(inside, "Ab"))).toEqual({ tag: "str", v: "BAAB" });
  });

  test("a nested lane works, and an empty lane leaves the copy", async () => {
    const nested = SLOT_UNIT(
      [
        "  text:upper",
        "  [",
        "    [",
        "      text:reverse",
        "    ] recipe:peek",
        "    fx:cat",
        "  ] recipe:peek",
        "  fx:cat",
      ].join("\n"),
    );
    // the inner step: copy "AB", its lane "BA": "ABBA"; the outer: "AB" and "ABBA"
    expect(top(await bakeFixture(nested, "Ab"))).toEqual({ tag: "str", v: "ABABBA" });
    const empty = SLOT_UNIT(["  text:upper", "  [", "  ] recipe:peek", "  fx:cat"].join("\n"));
    expect(top(await bakeFixture(empty, "Ab"))).toEqual({ tag: "str", v: "ABAB" });
  });

  test("CR260 a base-and-step op has the texts of a binary op: pipe base, and no pipe", async () => {
    const piped = SLOT_UNIT([...LEFT, "  fx:then"].join("\n"));
    expect(top(await bakeFixture(piped, "Ab"))).toEqual({ tag: "str", v: "ABab" });
    const none = SLOT_UNIT([...NONE, "  fx:then"].join("\n"));
    expect(top(await bakeFixture(none, "Ab"))).toEqual({ tag: "str", v: "abBA" });
  });

  test("a step with a slot is in the same stack position as any other: the word still leaves one value", async () => {
    const text = SLOT_UNIT([...LEFT, "  fx:cat", "  text:reverse"].join("\n"));
    const r = await bakeFixture(text, "Ab");
    expect(top(r)).toEqual({ tag: "str", v: "baBA" });
    expect(r.stack).toHaveLength(1);
  });
});

/*
 * RECIPES-1.2.md section 15.8, CR242 (fixture): a `relix:input` lane joined with the data above. `relix:input` is a
 * fixture over `input:tab` in its own vocabulary, as the engine's is FL over it (input.fth). The named inputs come from
 * a host installed for the call's signal, exactly as the baker installs one for a bake.
 */
async function bakeWithTabs(
  text: string,
  input: Uint8Array,
  tabs: Record<string, Uint8Array>,
): Promise<RunResult> {
  const rt = assembleRuntime(await loadBundleNode("all"));
  rt.setCurrentVocab("fx");
  rt.load(": cat ( str right:str -- str ) right core:cat ;\n", {
    unit: "fixture",
    scope: { current: "fx", using: [] },
  });
  rt.setCurrentVocab("relix");
  rt.load(": input ( any tab:str -- bytes ) tab input:tab ;\n", {
    unit: "fixture",
    scope: { current: "relix", using: [] },
  });
  loadUnit(rt, text);
  const controller = new AbortController();
  // The fixture is over input:tab with the tab name as its parameter, as input.fth writes its own words.
  const withdraw = provideInputHost(controller.signal, {
    read: (name) => tabs[name],
    names: () => Object.keys(tabs),
  });
  try {
    return await rt.call("bake:main", [bytes(input)], { signal: controller.signal });
  } finally {
    withdraw();
  }
}

describe("RECIPES-1.2 CR242 (run): a relix:input lane joined with the data above", () => {
  const TABS = {
    orders: ascii("id,total\n1,5\n2,7\n"),
    customers: ascii("ID,NAME\n1,ANN\n"),
  };
  const JOIN = SLOT_UNIT(
    [
      '  "orders" input:tab text:lower',
      "  [",
      '    "customers" relix:input text:lower',
      "  ] recipe:peek",
      "  fx:cat",
    ].join("\n"),
  );

  test("the lane reads customers through relix:input and fx:cat puts it after the orders", async () => {
    const r = await bakeWithTabs(JOIN, ascii("ignored"), TABS);
    expect(top(r)).toEqual({ tag: "str", v: "id,total\n1,5\n2,7\nid,name\n1,ann\n" });
    expect(r.stack).toHaveLength(1);
  });

  test("a tab the bake does not have fails in the lane, naming the tab", async () => {
    const r = await bakeWithTabs(JOIN, ascii("ignored"), { orders: TABS.orders });
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.error.message).toContain("no input tab named 'customers'");
  });
});
