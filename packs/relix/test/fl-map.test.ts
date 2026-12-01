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
 * Work package R9a: the value mapping of RELIX.md section 5 for `fl.*` arguments and results, in both directions, and the
 * NULL rules of section 5.4. These are the property tests of section 12.4 ("Value mapping" and "NULL"); the batching tests
 * are R9b's. The properties run over a seeded generator, so a failure repeats.
 *
 * The last block runs the mapping through the real engine: a function declared with the engine shim, its misses read as
 * tagged arguments, mapped to FL values and back, and filled in. It is one call of the identity function, not the loop of
 * section 6.5 (R9b).
 */
import { fileURLToPath } from "node:url";
import { ForgeError, getExtKind, nullValue } from "@forge/lang";
import type { Value } from "@forge/lang";
import { createPackLoader } from "@forge/packs";
import { createNodeProvider } from "@forge/ops/node";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { loadEngine, resetEngineForTests } from "../src/engine.js";
import { fromEngineResult } from "../src/interchange/from-engine.js";
import { parseRelixJson, stringifyRelixJson } from "../src/fl-bridge/exact-json.js";
import type { RelixJson } from "../src/fl-bridge/exact-json.js";
import { RelixDecimal, decimal } from "../src/fl-bridge/exact-json.js";
import {
  carrierOf,
  flResultToRelix,
  flToRelixJson,
  fillValueText,
  fractionToDecimal,
  hasNullArgument,
  relixArgToFl,
  relixJsonToFl,
} from "../src/fl-bridge/map.js";
import type { RatCodec, RelixKind, TaggedArg } from "../src/fl-bridge/map.js";

const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url));

beforeAll(async () => {
  // Loading the core bundle registers the `table` kind, which table-valued results are read through.
  await createPackLoader({ core: createNodeProvider(coreRoot), packs: {} }).loadBundle("all", []);
}, 120_000);

// --- a seeded generator ----------------------------------------------------------------------------------------------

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

const ALPHABET = [
  "a",
  "Z",
  " ",
  "0",
  "é",
  "中",
  "\u{1f600}",
  "\u{10ffff}",
  "\ud800",
  "\udfff",
  "\u0000",
  '"',
  "\\",
  "\n",
];

function genString(r: () => number): string {
  let s = "";
  for (let i = Math.floor(r() * 6); i > 0; i--) s += ALPHABET[Math.floor(r() * ALPHABET.length)];
  return s;
}

function genBigInt(r: () => number): bigint {
  const digits = 1 + Math.floor(r() * 30);
  let s = "";
  for (let i = 0; i < digits; i++) s += Math.floor(r() * 10);
  const n = BigInt(s);
  return r() < 0.5 ? -n : n;
}

/** A number that the nearest-double route keeps exactly: an integer of any size, or the shortest text of a double. */
function genNumber(r: () => number): RelixDecimal {
  const k = r();
  if (k < 0.4) return decimal(genBigInt(r).toString());
  const x = (r() - 0.5) * 10 ** Math.floor(r() * 40 - 20);
  return decimal(String(x));
}

function genJson(r: () => number, depth: number): RelixJson {
  const k = Math.floor(r() * (depth > 0 ? 7 : 5));
  switch (k) {
    case 0:
      return null;
    case 1:
      return r() < 0.5;
    case 2:
      return genString(r);
    case 3:
    case 4:
      return genNumber(r);
    case 5: {
      const n = Math.floor(r() * 4);
      return Array.from({ length: n }, () => genJson(r, depth - 1));
    }
    default: {
      const m = new Map<string, RelixJson>();
      for (let i = Math.floor(r() * 4); i > 0; i--) {
        // Keys that look like integers or are `__proto__` are ordinary keys. (Keys that differ in case are tested apart.)
        const keys = ["b", "a", "2", "1", "__proto__", "bytes_hex2", genString(r)];
        m.set(keys[Math.floor(r() * keys.length)] as string, genJson(r, depth - 1));
      }
      return m;
    }
  }
}

const tag = (t: RelixKind, v: RelixJson): TaggedArg => ({ t, v });
const roundTrip = (t: RelixKind, v: RelixJson, slot?: Parameters<typeof relixArgToFl>[1]) =>
  flResultToRelix(relixArgToFl(tag(t, v), slot));

function thrown(f: () => unknown): ForgeError {
  try {
    f();
  } catch (e) {
    expect(e).toBeInstanceOf(ForgeError);
    return e as ForgeError;
  }
  throw new Error("did not throw");
}

// --- numbers ---------------------------------------------------------------------------------------------------------

describe("integers, at and beyond 2^53", () => {
  const edges = [
    "0",
    "1",
    "-1",
    "9007199254740991",
    "9007199254740992",
    "9007199254740993",
    "-9007199254740991",
    "-9007199254740992",
    "-9007199254740993",
    "9223372036854775807",
    "9223372036854775808",
    "-9223372036854775809",
    "18446744073709551616",
    "123456789012345678901234567890",
  ];

  test("an integral NUMBER is an int, a bigint beyond the safe range, and comes back digit for digit", () => {
    for (const text of edges) {
      const v = relixArgToFl(tag("NUMBER", text));
      expect(v.tag, text).toBe("int");
      const n = BigInt(text);
      const safe = n >= BigInt(Number.MIN_SAFE_INTEGER) && n <= BigInt(Number.MAX_SAFE_INTEGER);
      expect(typeof (v as { v: unknown }).v, text).toBe(safe ? "number" : "bigint");
      expect(flResultToRelix(v), text).toEqual({ t: "NUMBER", v: text });
    }
  });

  test("random integers of up to 30 digits", () => {
    const r = prng(1);
    for (let i = 0; i < 500; i++) {
      const text = genBigInt(r).toString();
      expect(roundTrip("NUMBER", text)).toEqual({ t: "NUMBER", v: text });
    }
  });

  test("an integer inside a struct or array keeps every digit", () => {
    const j = new Map<string, RelixJson>([
      ["big", decimal("9007199254740993")],
      ["xs", [decimal("-9007199254740993"), decimal("18446744073709551616")]],
    ]);
    const back = flToRelixJson(relixJsonToFl(j));
    expect(stringifyRelixJson(back)).toBe(
      '{"big":9007199254740993,"xs":[-9007199254740993,18446744073709551616]}',
    );
    expect(back).toEqual(j);
  });
});

describe("decimals", () => {
  test("scale is not kept: trailing zeros go, an integral value is an int", () => {
    expect(roundTrip("NUMBER", "5.00")).toEqual({ t: "NUMBER", v: "5" });
    expect(relixArgToFl(tag("NUMBER", "5.00")).tag).toBe("int");
    expect(roundTrip("NUMBER", "2.50")).toEqual({ t: "NUMBER", v: "2.5" });
    expect(roundTrip("NUMBER", "-0.0")).toEqual({ t: "NUMBER", v: "0" });
    expect(roundTrip("NUMBER", "1e3")).toEqual({ t: "NUMBER", v: "1000" });
    expect(roundTrip("NUMBER", "1.5e-3")).toEqual({ t: "NUMBER", v: "0.0015" });
  });

  test("a non-integral NUMBER is the nearest double, and comes back as its shortest decimal", () => {
    expect(relixArgToFl(tag("NUMBER", "0.1"))).toEqual({ tag: "num", v: 0.1 });
    expect(roundTrip("NUMBER", "0.1")).toEqual({ t: "NUMBER", v: "0.1" });
    // 19 digits: beyond a double. The loss is the nearest double's shortest text (RELIX.md section 5.7).
    expect(roundTrip("NUMBER", "0.1000000000000000055511151231257827")).toEqual({
      t: "NUMBER",
      v: "0.1",
    });
    expect(roundTrip("NUMBER", "3.141592653589793238462643")).toEqual({
      t: "NUMBER",
      v: "3.141592653589793",
    });
  });

  test("random doubles round trip as their shortest decimal, however far from 1", () => {
    const r = prng(2);
    for (let i = 0; i < 1000; i++) {
      const x = (r() - 0.5) * 10 ** Math.floor(r() * 60 - 30);
      const text = String(x);
      const plain = decimal(text).decimal;
      expect(roundTrip("NUMBER", text), text).toEqual({ t: "NUMBER", v: plain });
      if (!Number.isInteger(x))
        expect(relixArgToFl(tag("NUMBER", text))).toEqual({ tag: "num", v: x });
    }
  });

  test("a value below 1 with more fraction digits than digits keeps its leading zeros", () => {
    expect(decimal("2.5e-12").decimal).toBe("0.0000000000025");
    expect(decimal("-1e-7").decimal).toBe("-0.0000001");
    expect(roundTrip("NUMBER", "2.3425094434060154e-12")).toEqual({
      t: "NUMBER",
      v: "0.0000000000023425094434060154",
    });
  });

  test("a result: num is NUMBER from the shortest decimal, -0 is 0, a non-finite value never crosses", () => {
    expect(flResultToRelix({ tag: "num", v: 0.1 })).toEqual({ t: "NUMBER", v: "0.1" });
    expect(flResultToRelix({ tag: "num", v: -0 })).toEqual({ t: "NUMBER", v: "0" });
    expect(flResultToRelix({ tag: "num", v: 1e21 })).toEqual({
      t: "NUMBER",
      v: "1000000000000000000000",
    });
    expect(flResultToRelix({ tag: "num", v: 5e-324 }).t).toBe("NUMBER");
    for (const v of [NaN, Infinity, -Infinity])
      expect(thrown(() => flResultToRelix({ tag: "num", v })).code).toBe("E_RANGE");
  });

  test("a NUMBER that is not a number is E_COERCE", () => {
    expect(thrown(() => relixArgToFl(tag("NUMBER", "abc"))).code).toBe("E_COERCE");
    expect(thrown(() => relixArgToFl(tag("NUMBER", true))).code).toBe("E_COERCE");
  });
});

describe("rat (section 5.5), when the symbolic pack gives a codec", () => {
  const rat = (n: bigint, d: bigint): Value => ({ tag: "ext", kind: "rat", v: { n, d } });
  const codec: RatCodec = {
    parts: (v) => {
      const p = (v as { v: { n: bigint; d: bigint } }).v;
      return { num: p.n, den: p.d };
    },
    make: (n, d) => rat(n, d),
  };
  const slot = { type: "ext" as const, kind: "rat" };

  test("NUMBER to rat only for a slot declared ext{rat}: the unscaled value over 10^scale, reduced", () => {
    expect(relixArgToFl(tag("NUMBER", "12.50"), slot, { rat: codec })).toEqual(rat(25n, 2n));
    expect(relixArgToFl(tag("NUMBER", "0.1"), slot, { rat: codec })).toEqual(rat(1n, 10n));
    expect(relixArgToFl(tag("NUMBER", "-0.125"), slot, { rat: codec })).toEqual(rat(-1n, 8n));
    expect(relixArgToFl(tag("NUMBER", "7"), slot, { rat: codec })).toEqual(rat(7n, 1n));
    expect(relixArgToFl(tag("NUMBER", "0"), slot, { rat: codec })).toEqual(rat(0n, 1n));
    // Chosen by the declared type, never by the value.
    expect(relixArgToFl(tag("NUMBER", "0.1"), { type: "num" }, { rat: codec })).toEqual({
      tag: "num",
      v: 0.1,
    });
    expect(relixArgToFl(tag("NUMBER", "0.1"), undefined, { rat: codec }).tag).toBe("num");
  });

  test("no codec (the pack is off): a rat slot is E_COERCE, nothing else changes", () => {
    expect(thrown(() => relixArgToFl(tag("NUMBER", "0.1"), slot)).code).toBe("E_COERCE");
    expect(roundTrip("NUMBER", "0.1")).toEqual({ t: "NUMBER", v: "0.1" });
    expect(thrown(() => flResultToRelix(rat(1n, 2n))).code).toBe("E_COERCE");
  });

  test("rat to NUMBER when the denominator divides a power of ten", () => {
    const to = (n: bigint, d: bigint) => flResultToRelix(rat(n, d), { rat: codec });
    expect(to(1n, 8n)).toEqual({ t: "NUMBER", v: "0.125" });
    expect(to(-7n, 20n)).toEqual({ t: "NUMBER", v: "-0.35" });
    expect(to(5n, 1n)).toEqual({ t: "NUMBER", v: "5" });
    expect(to(6n, 4n)).toEqual({ t: "NUMBER", v: "1.5" });
    expect(to(1n, 1024n)).toEqual({ t: "NUMBER", v: "0.0009765625" });
    expect(to(0n, 7n)).toEqual({ t: "NUMBER", v: "0" });
  });

  test("otherwise E_COERCE, reason 'not a terminating decimal', with a hint", () => {
    for (const [n, d] of [
      [1n, 3n],
      [2n, 7n],
      [1n, 6n],
      [-5n, 12n],
    ] as const) {
      const e = thrown(() => flResultToRelix(rat(n, d), { rat: codec }));
      expect(e.code).toBe("E_COERCE");
      expect(e.detail["reason"]).toBe("not a terminating decimal");
      expect(String(e.detail["hint"])).toContain(">num");
    }
  });

  test("property: a terminating fraction is exactly its decimal, a decimal makes the same fraction back", () => {
    const r = prng(3);
    for (let i = 0; i < 500; i++) {
      const twos = BigInt(Math.floor(r() * 12));
      const fives = BigInt(Math.floor(r() * 12));
      const d = 2n ** twos * 5n ** fives;
      const n = genBigInt(r) % 10n ** 15n;
      const text = fractionToDecimal(n, d) as string;
      expect(text, `${n}/${d}`).not.toBeNull();
      const [w = "0", f = ""] = text.replace("-", "").split(".");
      const scaled = BigInt(w + f) * (text.startsWith("-") ? -1n : 1n);
      expect(scaled * d).toBe(n * 10n ** BigInt(f.length));
      const back = relixArgToFl(tag("NUMBER", text), slot, { rat: codec }) as {
        v: { n: bigint; d: bigint };
      };
      expect(back.v.n * d).toBe(n * back.v.d);
    }
  });
});

// --- strings, temporals, booleans --------------------------------------------------------------------------------------

describe("strings", () => {
  test("astral characters and lone surrogates survive, as UTF-16 code units", () => {
    for (const s of [
      "",
      "plain",
      "\u{1f600}",
      "a\u{10ffff}b",
      "\ud800",
      "\udfff",
      "\ud800\ud800",
      "\udc00\ud800",
      "x\ud83dy",
      "\u0000",
    ]) {
      expect(roundTrip("STRING", s), JSON.stringify(s)).toEqual({ t: "STRING", v: s });
      expect(relixArgToFl(tag("STRING", s))).toEqual({ tag: "str", v: s });
    }
  });

  test("random strings, alone and inside a struct that goes through JSON text", () => {
    const r = prng(4);
    for (let i = 0; i < 500; i++) {
      const s = genString(r);
      expect(roundTrip("STRING", s)).toEqual({ t: "STRING", v: s });
      const st = new Map<string, RelixJson>([[s, [s]]]);
      const text = stringifyRelixJson(st);
      expect(parseRelixJson(text)).toEqual(st);
      expect(flToRelixJson(relixJsonToFl(parseRelixJson(text)))).toEqual(st);
    }
  });

  test("BOOLEAN is bool", () => {
    expect(roundTrip("BOOLEAN", true)).toEqual({ t: "BOOLEAN", v: true });
    expect(roundTrip("BOOLEAN", false)).toEqual({ t: "BOOLEAN", v: false });
    expect(thrown(() => relixArgToFl(tag("BOOLEAN", "true"))).code).toBe("E_COERCE");
  });
});

describe("every date and time type crosses as ISO text", () => {
  const samples: [RelixKind, string][] = [
    ["DATE", "2026-11-23"],
    ["DATE", "-0001-01-01"],
    ["TIME", "13:40:00"],
    ["TIME", "00:00:00.123456789"],
    ["TIMESTAMP", "2026-11-23T10:00:00Z"],
    ["TIMESTAMP", "2026-11-23T10:00:00.5Z"],
    ["TIMESTAMPTZ", "2026-11-23T10:00:00+01:00"],
    ["TIMESTAMPTZ", "2026-11-23T10:00:00-05:30"],
    ["DURATION", "P1Y2MT12H"],
    ["DURATION", "PT0S"],
  ];
  test("to FL as str; back as STRING with the same text (the type is not kept, section 5.7)", () => {
    for (const [t, text] of samples) {
      expect(relixArgToFl(tag(t, text))).toEqual({ tag: "str", v: text });
      expect(roundTrip(t, text), `${t} ${text}`).toEqual({ t: "STRING", v: text });
    }
  });
  test("a temporal that is not text is E_COERCE", () => {
    for (const [t] of samples)
      expect(thrown(() => relixArgToFl(tag(t, 5 as never))).code).toBe("E_COERCE");
  });
  test("a temporal inside a struct is its text", () => {
    const j = new Map<string, RelixJson>(samples.map(([t, s]) => [t, s]));
    expect(flToRelixJson(relixJsonToFl(j))).toEqual(j);
  });
});

// --- nested values ---------------------------------------------------------------------------------------------------

describe("nested structs and arrays", () => {
  test("a struct is a record with the same keys in the same order, an array a list", () => {
    const j = new Map<string, RelixJson>([
      ["z", decimal("1")],
      ["b", [true, null, "x", new Map([["k", decimal("2.5")]])]],
    ]);
    const v = relixArgToFl(tag("STRUCT", j));
    expect(v.tag).toBe("record");
    expect([...(v as { v: ReadonlyMap<string, Value> }).v.keys()]).toEqual(["z", "b"]);
    expect(flResultToRelix(v)).toEqual({ t: "STRUCT", v: j });
    const a = relixArgToFl(tag("ARRAY", [decimal("1"), "a"]));
    expect(a.tag).toBe("list");
    expect(flResultToRelix(a)).toEqual({ t: "ARRAY", v: [decimal("1"), "a"] });
  });

  test("keys that look like integers keep the struct's order, and __proto__ is a key", () => {
    const j = new Map<string, RelixJson>([
      ["2", 1 as never],
      ["1", 2 as never],
      ["__proto__", "p"],
      ["a", null],
    ]);
    const text = stringifyRelixJson(j);
    expect(text).toBe('{"2":1,"1":2,"__proto__":"p","a":null}');
    const parsed = parseRelixJson(text) as ReadonlyMap<string, RelixJson>;
    expect([...parsed.keys()]).toEqual(["2", "1", "__proto__", "a"]);
    const back = flToRelixJson(relixJsonToFl(parsed)) as ReadonlyMap<string, RelixJson>;
    expect([...back.keys()]).toEqual(["2", "1", "__proto__", "a"]);
  });

  test("a struct with the one key 'decimal' is a struct, not a number", () => {
    const j = new Map<string, RelixJson>([["decimal", "5"]]);
    expect(flToRelixJson(relixJsonToFl(j))).toEqual(j);
    expect(stringifyRelixJson(j)).toBe('{"decimal":"5"}');
  });

  test("property: Relix to FL to Relix is the identity on nested values, and on their JSON text", () => {
    const r = prng(5);
    for (let i = 0; i < 1000; i++) {
      const j = genJson(r, 4);
      const fl = relixJsonToFl(j);
      const back = flToRelixJson(fl);
      expect(stringifyRelixJson(back)).toBe(stringifyRelixJson(j));
      expect(back).toEqual(j);
      expect(flToRelixJson(relixJsonToFl(parseRelixJson(stringifyRelixJson(j))))).toEqual(j);
    }
  });

  test("property: FL to Relix to FL is the identity on FL values that map", () => {
    const r = prng(6);
    for (let i = 0; i < 500; i++) {
      const fl = relixJsonToFl(genJson(r, 4));
      expect(relixJsonToFl(flToRelixJson(fl))).toEqual(fl);
    }
  });

  test("nesting beyond the limit is E_LIMIT_VALUE, not a stack overflow", () => {
    let j: RelixJson = decimal("1");
    for (let i = 0; i < 600; i++) j = [j];
    expect(thrown(() => relixJsonToFl(j)).code).toBe("E_LIMIT_VALUE");
    const text = "[".repeat(600) + "]".repeat(600);
    expect(() => parseRelixJson(text)).toThrow(/too deep/);
  });

  test("the exact JSON reader keeps digits and refuses what is not JSON", () => {
    const j = parseRelixJson('{"a":[1.50,-0,1e2,12345678901234567890.123],"b":{}}') as ReadonlyMap<
      string,
      RelixJson
    >;
    expect(stringifyRelixJson(j)).toBe('{"a":[1.5,0,100,12345678901234567890.123],"b":{}}');
    for (const bad of ["", "{", "[1,]", '{"a"}', "nul", "01", '{"a":1}x', '"\\']) {
      expect(() => parseRelixJson(bad), bad).toThrow(SyntaxError);
    }
    expect(() => stringifyRelixJson(Number.NaN)).toThrow(RangeError);
  });
});

// --- bytes ---------------------------------------------------------------------------------------------------------------

describe("bytes as the carrier { bytes_hex } (section 5.6)", () => {
  const bytesSlot = { type: "bytes" as const };

  test("an FL bytes result is the carrier, lower-case hex", () => {
    const r = flResultToRelix({ tag: "bytes", v: new Uint8Array([0, 1, 0xab, 0xff]) });
    expect(r).toEqual({ t: "STRUCT", v: new Map([["bytes_hex", "0001abff"]]) });
    expect(flResultToRelix({ tag: "bytes", v: new Uint8Array(0) })).toEqual({
      t: "STRUCT",
      v: new Map([["bytes_hex", ""]]),
    });
  });

  test("a bytes slot reads the carrier as bytes, and text as text for FL to coerce", () => {
    expect(relixArgToFl(tag("STRUCT", carrierOf(new Uint8Array([1, 2]))), bytesSlot)).toEqual({
      tag: "bytes",
      v: new Uint8Array([1, 2]),
    });
    expect(relixArgToFl(tag("STRUCT", new Map([["bytes_hex", "ABcd"]])), bytesSlot)).toEqual({
      tag: "bytes",
      v: new Uint8Array([0xab, 0xcd]),
    });
    expect(relixArgToFl(tag("STRING", "hello"), bytesSlot)).toEqual({ tag: "str", v: "hello" });
    expect(relixArgToFl(tag("STRING", "6869"), bytesSlot)).toEqual({ tag: "str", v: "6869" });
  });

  test("property: bytes to carrier to bytes is the identity, and the digest composes", () => {
    const r = prng(7);
    for (let i = 0; i < 300; i++) {
      const b = new Uint8Array(Math.floor(r() * 40));
      for (let k = 0; k < b.length; k++) b[k] = Math.floor(r() * 256);
      const out = flResultToRelix({ tag: "bytes", v: b });
      expect(out.t).toBe("STRUCT");
      const back = relixArgToFl(tag("STRUCT", (out as { v: RelixJson }).v), bytesSlot);
      expect(back).toEqual({ tag: "bytes", v: b });
    }
  });

  test("bad hex is E_COERCE", () => {
    for (const hex of ["abc", "zz", "0x00", " 00"])
      expect(
        thrown(() => relixArgToFl(tag("STRUCT", new Map([["bytes_hex", hex]])), bytesSlot)).code,
        hex,
      ).toBe("E_COERCE");
  });

  test("the carrier is recognised only where a slot is bytes", () => {
    const c = carrierOf(new Uint8Array([1]));
    expect(relixArgToFl(tag("STRUCT", c), { type: "str" }).tag).toBe("record");
    expect(relixArgToFl(tag("STRUCT", c)).tag).toBe("record");
    // Not with another key, and not nested.
    const extra = new Map<string, RelixJson>([
      ["bytes_hex", "01"],
      ["x", null],
    ]);
    expect(relixArgToFl(tag("STRUCT", extra), bytesSlot).tag).toBe("record");
    expect(relixArgToFl(tag("ARRAY", [c]), bytesSlot).tag).toBe("list");
    expect(flToRelixJson({ tag: "list", v: [{ tag: "bytes", v: new Uint8Array([9]) }] })).toEqual([
      new Map([["bytes_hex", "09"]]),
    ]);
  });
});

// --- keys that differ only in case -------------------------------------------------------------------------------------

describe("case-colliding keys", () => {
  test("Relix to FL: both keys cross, FL keys are case-sensitive", () => {
    const j = new Map<string, RelixJson>([
      ["a", decimal("1")],
      ["A", decimal("2")],
    ]);
    const v = relixArgToFl(tag("STRUCT", j)) as { v: ReadonlyMap<string, Value> };
    expect([...v.v.keys()]).toEqual(["a", "A"]);
  });

  test("FL to Relix: refused, because Relix field lookup would pick one silently", () => {
    const v: Value = {
      tag: "record",
      v: new Map<string, Value>([
        ["Key", { tag: "int", v: 1 }],
        ["kEY", { tag: "int", v: 2 }],
      ]),
    };
    const e = thrown(() => flResultToRelix(v));
    expect(e.code).toBe("E_COERCE");
    expect(e.detail["reason"]).toBe("case-colliding keys");
    expect(e.detail["keys"]).toEqual(["Key", "kEY"]);
    const nested: Value = { tag: "list", v: [v] };
    expect(thrown(() => flResultToRelix(nested)).code).toBe("E_COERCE");
  });

  test("keys that differ in more than case are fine, as are one-to-many case mappings", () => {
    const keys = ["a", "b", "ß", "SS", "İ", "i"];
    const v: Value = {
      tag: "record",
      v: new Map<string, Value>(keys.map((k) => [k, { tag: "int", v: 1 }])),
    };
    expect(flResultToRelix(v).t).toBe("STRUCT");
  });
});

// --- NULL (sections 5.1, 5.2 and 5.4) ---------------------------------------------------------------------------------

describe("NULL", () => {
  test("a NULL argument is detected before any mapping, so no call is made", () => {
    expect(hasNullArgument([tag("NUMBER", "1"), null])).toBe(true);
    expect(hasNullArgument([undefined])).toBe(true);
    expect(hasNullArgument([tag("NUMBER", "1"), tag("STRING", "")])).toBe(false);
    expect(hasNullArgument([])).toBe(false);
  });

  test("a nested NULL crosses as ext{null}, as the value of a record field or a list element", () => {
    const j = new Map<string, RelixJson>([
      ["a", null],
      ["b", [null, decimal("1")]],
    ]);
    const v = relixArgToFl(tag("STRUCT", j));
    const fields = (v as { v: ReadonlyMap<string, Value> }).v;
    expect(fields.get("a")).toEqual(nullValue());
    expect((fields.get("b") as { v: Value[] }).v[0]).toEqual(nullValue());
    expect(flResultToRelix(v)).toEqual({ t: "STRUCT", v: j });
  });

  test("an ext{null} in a returned record or list comes back as NULL", () => {
    const v: Value = {
      tag: "record",
      v: new Map<string, Value>([
        ["x", nullValue()],
        ["l", { tag: "list", v: [nullValue(), { tag: "str", v: "s" }] }],
      ]),
    };
    expect(flResultToRelix(v)).toEqual({
      t: "STRUCT",
      v: new Map<string, RelixJson>([
        ["x", null],
        ["l", [null, "s"]],
      ]),
    });
  });

  test("a whole result of ext{null} is NULL, and fills as JSON null", () => {
    expect(flResultToRelix(nullValue())).toEqual({ t: "NULL" });
    expect(fillValueText({ t: "NULL" })).toBe("null");
  });

  test("a deeply nested NULL (null in a list in a record in a list)", () => {
    const j: RelixJson = [new Map([["k", [null, [null]]]])];
    expect(flToRelixJson(relixJsonToFl(j))).toEqual(j);
  });
});

// --- what does not map --------------------------------------------------------------------------------------------------

describe("what does not map", () => {
  test("quot, file and other ext kinds are E_COERCE, alone or nested", () => {
    const code = (name: string): Value => ({
      tag: "file",
      v: { name, type: "x", bytes: new Uint8Array(0) },
    });
    const unmappable: Value[] = [
      code("f"),
      { tag: "ext", kind: "relation", v: {} },
      { tag: "ext", kind: "array", v: {} },
      { tag: "quot", v: {} as never },
    ];
    for (const v of unmappable) {
      expect(thrown(() => flResultToRelix(v)).code).toBe("E_COERCE");
      expect(thrown(() => flResultToRelix({ tag: "list", v: [v] })).code).toBe("E_COERCE");
    }
  });
});

// --- table-valued words (section 6.7) ----------------------------------------------------------------------------------

describe("ext{table} results", () => {
  const table = (columns: object[], rows: unknown[][]) =>
    getExtKind("table")?.fromText?.(JSON.stringify({ columns, rows }));

  test("an ARRAY of STRUCT, one struct per row, with the columns as fields", () => {
    const t = fromEngineResult(
      [
        { name: "id", type: "NUMBER" },
        { name: "name", type: "STRING" },
        { name: "ok", type: "BOOLEAN" },
        { name: "d", type: "DATE" },
        { name: "doc", type: "STRUCT" },
        { name: "raw", type: "STRUCT" },
      ],
      [
        [1, "a", true, "2026-11-23", { x: [1, null] }, { bytes_hex: "ff" }],
        ["9007199254740993", "\ud800", false, null, null, null],
      ],
    );
    const r = flResultToRelix({ tag: "ext", kind: "table", v: t });
    expect(r.t).toBe("ARRAY");
    const rows = (r as { v: readonly ReadonlyMap<string, RelixJson>[] }).v;
    expect(rows).toHaveLength(2);
    expect([...rows[0]!.keys()]).toEqual(["id", "name", "ok", "d", "doc", "raw"]);
    expect(rows[0]!.get("id")).toEqual(decimal("1"));
    expect(rows[0]!.get("d")).toBe("2026-11-23");
    expect(stringifyRelixJson(rows[0]!.get("doc") as RelixJson)).toBe('{"x":[1,null]}');
    expect(rows[0]!.get("raw")).toEqual(new Map([["bytes_hex", "ff"]]));
    expect(rows[1]!.get("id")).toEqual(decimal("9007199254740993"));
    expect(rows[1]!.get("name")).toBe("\ud800");
    expect(rows[1]!.get("d")).toBeNull();
    expect(rows[1]!.get("raw")).toBeNull();
    // The rows map on to FL and back.
    const arr = (r as { v: RelixJson }).v;
    expect(flToRelixJson(relixJsonToFl(arr))).toEqual(arr);
  });

  test("a table with no rows is an empty ARRAY", () => {
    const t = table([{ name: "a", type: "int" }], []);
    expect(flResultToRelix({ tag: "ext", kind: "table", v: t })).toEqual({ t: "ARRAY", v: [] });
  });

  test("more rows than maxRowsPerCall is E_LIMIT_VALUE", () => {
    const rows = Array.from({ length: 11 }, (_x, i) => [i]);
    const t = table([{ name: "a", type: "int" }], rows);
    const e = thrown(() =>
      flResultToRelix({ tag: "ext", kind: "table", v: t }, { maxRowsPerCall: 10 }),
    );
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(flResultToRelix({ tag: "ext", kind: "table", v: t }, { maxRowsPerCall: 11 }).t).toBe(
      "ARRAY",
    );
  });
});

// --- the fill text -----------------------------------------------------------------------------------------------------

describe("the text of a flFill value", () => {
  test("a NUMBER is bare, a STRING is JSON, a struct is JSON with exact numbers", () => {
    expect(fillValueText({ t: "NUMBER", v: "12345678901234567890.5" })).toBe(
      "12345678901234567890.5",
    );
    expect(fillValueText({ t: "STRING", v: 'a"\ud800' })).toBe('"a\\"\\ud800"');
    expect(fillValueText({ t: "BOOLEAN", v: false })).toBe("false");
    expect(fillValueText({ t: "ARRAY", v: [decimal("1"), null] })).toBe("[1,null]");
    expect(fillValueText(flResultToRelix({ tag: "bytes", v: new Uint8Array([1]) }))).toBe(
      '{"bytes_hex":"01"}',
    );
  });
});

// --- through the engine ------------------------------------------------------------------------------------------------

describe("through the engine: one call of an identity function", () => {
  afterAll(() => resetEngineForTests());

  /** Runs `π fl.t.id(a) → r (T)` once the way section 6.5 does: discover, map, fill, run again. */
  async function viaEngine(a: string, declared: "ANY" | "NUMBER" | "STRING" | "BOOLEAN" | "DATE") {
    const engine = await loadEngine();
    const opened = JSON.parse(engine.open()) as { session: number };
    const s = opened.session;
    try {
      JSON.parse(
        engine.flConfigure(s, {
          functions: [{ name: "fl.t.id", args: [declared], returns: declared }],
        }),
      );
      const ty = declared;
      // JSON text, so that a number in it keeps its digits.
      engine.registerTable(
        s,
        "T",
        `{"columns":[{"name":"a","type":"${ty}"}],"rows":[[${a}],[null]]}` as never,
      );
      const script = "query { π fl.t.id(a) → r (T) };";
      const first = engine.run(s, script) as string;
      const misses = (
        JSON.parse(first) as {
          fl: { misses: { key: string; args: { t: RelixKind; v: unknown }[] }[] };
        }
      ).fl.misses;
      // The NULL row made no call and no miss (section 5.4).
      expect(misses).toHaveLength(1);
      const entries = misses.map((m) => {
        const arg = parseArg(first, m.key);
        const fl = relixArgToFl(arg);
        return `{"key":${JSON.stringify(m.key)},"value":${fillValueText(flResultToRelix(fl))}}`;
      });
      const filled = JSON.parse(engine.flFill(s, `[${entries.join(",")}]` as never)) as {
        ok: boolean;
      };
      expect(filled.ok).toBe(true);
      const raw = engine.run(s, script);
      const second = JSON.parse(raw) as {
        ok: boolean;
        results: { rows: unknown[][] }[];
        error?: unknown;
      };
      expect(second.ok, raw).toBe(true);
      return Object.assign(second.results[0]!.rows, { raw });
    } finally {
      engine.close(s);
    }
  }

  /** The miss's arguments read with the exact reader: the response is JSON text and its numbers keep their digits. */
  function parseArg(response: string, key: string): TaggedArg {
    const doc = parseRelixJson(response) as ReadonlyMap<string, RelixJson>;
    const misses = (doc.get("fl") as ReadonlyMap<string, RelixJson>).get(
      "misses",
    ) as readonly ReadonlyMap<string, RelixJson>[];
    const m = misses.find((x) => x.get("key") === key) as ReadonlyMap<string, RelixJson>;
    const first = (m.get("args") as readonly ReadonlyMap<string, RelixJson>[])[0] as ReadonlyMap<
      string,
      RelixJson
    >;
    return { t: first.get("t") as RelixKind, v: first.get("v") as RelixJson };
  }

  test("an integral NUMBER of 20 digits goes to FL and back untouched, a decimal as its double", async () => {
    const big = await viaEngine("12345678901234567890", "NUMBER");
    expect(big[0]![0]).toBe("12345678901234567890");
    expect(big[1]![0]).toBeNull();
    const dec = await viaEngine("0.1000000000000000055511151231257827", "NUMBER");
    expect(dec[0]![0]).toBe("0.1");
  });

  test("a STRUCT with big integers, decimals, nulls and a lone surrogate", async () => {
    const doc = '{"Key":1,"other":[9007199254740993,null,"\\ud800",2.5,{"n":null}],"2":0,"1":1}';
    const rows = await viaEngine(doc, "ANY");
    expect(rows).toHaveLength(2);
    const out = rows[0]![0] as { k: string; v: unknown };
    expect(out.k).toBe("STRUCT");
    // The digits are checked on the engine's own text: JSON.parse here would round them.
    expect(rows.raw).toContain('"other":[9007199254740993,null,"');
    expect(rows.raw).toContain('",2.5,{"n":null}]');
    expect((out.v as { other: unknown[] }).other[2]).toBe("\ud800");
    expect(rows.raw).toContain('"2":0,"1":1');
    expect(out.v).toBeDefined();
    expect(rows[1]![0]).toBeNull();
  });
});
