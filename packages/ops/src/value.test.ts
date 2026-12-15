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
 * Tests for the `value` vocabulary (vocab/value.fth, WP V1): value:get, value:to-text, value:to-json,
 * value:from-json, value:keys and value:length. Expected values are worked out from the path grammar and the
 * display rules of LANGUAGE.md section 3.3 and RFC 8259, not copied from another tool.
 */
import { createInProcessBaker } from "@forge/worker";
import { valueHelpers } from "@forge/lang";
import type { Value } from "@forge/lang";
import { describe, expect, test } from "vitest";
import { assembleRuntime } from "./bundle.js";
import { buildCatalogue } from "./catalogue.js";
import { loadBundleNode } from "./sources-node.js";

const { int, num, str, bool, list, bytes } = valueHelpers;
const bundle = await loadBundleNode(["json", "value"]);
const runtime = assembleRuntime(bundle);
runtime.load(`IN: probe
: solved ( -- record )
  { { "key" "KEY" } { "plaintext" "HELLO" } { "score" -1.5 } { "seed" 7 } } >record ;
`);

type Result = Awaited<ReturnType<typeof runtime.call>>;
const code = (r: Result) => (r.ok ? "ok" : r.error.code);
const message = (r: Result) => (r.ok ? "" : r.error.message);
const top = (r: Result): Value => {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.stack[r.stack.length - 1] as Value;
};
const json = (t: string) => runtime.call("json:parse", [str(t)]);
const parsed = async (t: string) => top(await json(t));
const get = (v: Value, path: string, missing = "error", dflt = "") =>
  runtime.call("value:get", [v, str(path), str(missing), str(dflt)]);
const getJson = (t: string, path: string) => json(t).then(async (r) => get(top(r), path));
const text = (r: Result) => top(r).v as string;
const compact = async (r: Result) => text(await runtime.call("json:compact", [top(r)]));

const DOC =
  '{"items":[{"name":"a","n":1},{"name":"b","n":2}],"odd key":[10,20,30],"a-b":true,"nil":null}';

describe("value:get: paths", () => {
  test.each([
    ["", DOC],
    ["$", DOC],
    ["items[0].name", '"a"'],
    ["$.items[1].n", "2"],
    ["items[-1].name", '"b"'],
    ["items[-2].name", '"a"'],
    ["$items[0].n", "1"],
    ['["odd key"][2]', "30"],
    ['$["odd key"][-1]', "30"],
    ['["items"][0]["name"]', '"a"'],
    [".items[0].n", "1"],
    ["a-b", "true"],
    ['["odd key"][-0]', "10"],
    ["nil", "null"],
    ['["a\\u002db"]', "true"],
  ])("path %j", async (path, expected) => {
    expect(await compact(await getJson(DOC, path))).toBe(expected);
  });

  test("a top-level list is indexed from the start", async () => {
    expect(await compact(await getJson("[5,[6,7]]", "[1][0]"))).toBe("6");
    expect(await compact(await getJson("[5,[6,7]]", "[-1][-1]"))).toBe("7");
  });

  test("a quoted key may hold dots, quotes, brackets and an empty text", async () => {
    const d = '{"a.b":1,"q\\"":2,"[0]":3,"":4}';
    expect(await compact(await getJson(d, '["a.b"]'))).toBe("1");
    expect(await compact(await getJson(d, '["q\\""]'))).toBe("2");
    expect(await compact(await getJson(d, '["[0]"]'))).toBe("3");
    expect(await compact(await getJson(d, '[""]'))).toBe("4");
  });

  test("a string value is a str, an int an int, a num a num", async () => {
    expect(top(await getJson('{"a":"x"}', "a"))).toEqual(str("x"));
    expect(top(await getJson('{"a":3}', "a"))).toEqual(int(3));
    expect(top(await getJson('{"a":3.5}', "a"))).toEqual(num(3.5));
    expect(top(await getJson('{"a":false}', "a"))).toEqual(bool(false));
  });

  test("a record built in FL is read as it is", async () => {
    const r = await runtime.call("probe:solved", []);
    expect(text(await get(top(r), "plaintext"))).toBe("HELLO");
    expect(top(await get(top(r), "seed"))).toEqual(int(7));
    expect(top(await get(top(r), "score"))).toEqual(num(-1.5));
  });

  test("a list built in FL is indexed", async () => {
    const l = list([int(1), int(2), int(3)]);
    expect(top(await get(l, "[1]"))).toEqual(int(2));
    expect(top(await get(l, "[-3]"))).toEqual(int(1));
  });

  test("text and bytes are read as JSON first", async () => {
    expect(await compact(await get(str(DOC), "items[0].n"))).toBe("1");
    const b = bytes(Uint8Array.from([...'{"a":[1,2]}'].map((c) => c.charCodeAt(0))));
    expect(await compact(await get(b, "a[1]"))).toBe("2");
    expect(await compact(await get(str('"hi"'), ""))).toBe('"hi"');
  });
});

describe("value:get: errors", () => {
  test.each([
    ["no key plain", "plain", 'no key "plain" at $'],
    ["no key nested", "items[0].zzz", 'no key "zzz" at $.items[0]'],
    ["odd key shown quoted", '["odd key"][7]', 'no element [7] at $["odd key"] (length 3)'],
    ["index out of range", "items[2]", "no element [2] at $.items (length 2)"],
    ["negative out of range", "items[-3]", "no element [-3] at $.items (length 2)"],
    ["key on a list", "items.name", 'cannot read the key "name" of the list at $.items'],
    ["index on a record", "[0]", "cannot read the index [0] of the record at $"],
    ["key on a scalar", "a-b.x", 'cannot read the key "x" of the bool at $.a-b'],
    ["index on a scalar", "items[0].n[0]", "cannot read the index [0] of the int at $.items[0].n"],
    ["key on null", "nil.x", 'cannot read the key "x" of the null at $.nil'],
  ])("%s", async (_n, path, msg) => {
    const r = await getJson(DOC, path);
    expect(code(r)).toBe("E_RANGE");
    expect(message(r)).toBe(msg);
  });

  test.each([
    ["items.", 6, "expected a name"],
    ["items[", 6, "expected a number or a quoted key after ["],
    ["items[]", 6, "expected a number or a quoted key after ["],
    ["items[-]", 7, "expected digits in the index"],
    ["items[1", 7, "expected ] after the index"],
    ["items[01]", 6, "an index has no leading zero"],
    ["items[1x]", 7, "expected ] after the index"],
    ['["a', 1, "no closing quote"],
    ['["a" ]', 4, "expected ] after the quoted key"],
    ['["\\q"]', 1, "not a JSON string"],
    ["items[0]x", 8, "expected . or ["],
    ["a b", 1, "expected . or ["],
    [".1a", 1, "expected a name"],
    ["1a", 0, "expected . or ["],
    ["$ ", 1, "expected . or ["],
    ["-a", 0, "expected . or ["],
  ])("malformed path %j is E_RANGE at position %i", async (path, pos, why) => {
    const r = await getJson(DOC, path);
    expect(code(r)).toBe("E_RANGE");
    expect(message(r)).toContain(`bad path at position ${pos}: `);
    expect(message(r)).toContain(why);
  });

  test("a malformed path is an error even with missing set to default", async () => {
    const r = await get(await parsed(DOC), "items[", "default", "x");
    expect(code(r)).toBe("E_RANGE");
  });

  test("text that is not JSON is E_COERCE, for str and for invalid UTF-8 bytes", async () => {
    expect(code(await get(str("hello"), "a"))).toBe("E_COERCE");
    expect(code(await get(str('{"a":1,"a":2}'), "a"))).toBe("E_COERCE");
    expect(code(await get(bytes(Uint8Array.from([0xff, 0xfe])), "a"))).toBe("E_COERCE");
  });
});

describe("value:get: the fallback", () => {
  test("missing=default gives the default text for every failure that is not a bad path", async () => {
    const v = await parsed(DOC);
    for (const p of ["plain", "items[9]", "items.name", "[0]", "a-b.x", "nil.x"]) {
      const r = await get(v, p, "default", "none");
      expect(top(r)).toEqual(str("none"));
    }
    expect(top(await get(v, "plain", "default"))).toEqual(str(""));
  });

  test("a value that is there is not replaced", async () => {
    const v = await parsed(DOC);
    expect(top(await get(v, "items[0].n", "default", "none"))).toEqual(int(1));
    expect(top(await get(v, "nil", "default", "none"))).toEqual(await parsed("null"));
  });

  test("an unknown choice is E_PARAM_INVALID", async () => {
    const r = await get(await parsed(DOC), "a-b", "skip");
    expect(code(r)).toBe("E_PARAM_INVALID");
  });
});

describe("value:to-text", () => {
  const to = (v: Value) => runtime.call("value:to-text", [v]);
  test("str and bytes", async () => {
    expect(text(await to(str("héllo")))).toBe("héllo");
    const b = bytes(Uint8Array.from([0xc3, 0xa9]));
    expect(text(await to(b))).toBe("é");
    expect(code(await to(bytes(Uint8Array.from([0xc3]))))).toBe("E_COERCE");
  });

  test("int, num and bool use the display form of LANGUAGE.md 3.3", async () => {
    expect(text(await to(int(7)))).toBe("7");
    expect(text(await to(int(-12)))).toBe("-12");
    expect(text(await to(num(2.5)))).toBe("2.5");
    expect(text(await to(num(100)))).toBe("100.0");
    expect(text(await to(num(-0.0)))).toBe("-0.0");
    expect(text(await to(num(1e21)))).toBe("1e+21");
    expect(text(await to(num(1e-7)))).toBe("1e-7");
    expect(text(await to(bool(true)))).toBe("true");
    expect(text(await to(bool(false)))).toBe("false");
    const big = await parsed("123456789012345678901234567890");
    expect(text(await to(big))).toBe("123456789012345678901234567890");
  });

  test("record, list and null are compact JSON", async () => {
    expect(text(await to(await parsed('{"a": [1, 2.0, "x"], "b": null}')))).toBe(
      '{"a":[1,2.0,"x"],"b":null}',
    );
    expect(text(await to(list([])))).toBe("[]");
    expect(text(await to(await parsed("null")))).toBe("null");
  });

  test("bytes inside a record is E_TYPE", async () => {
    const r = await to(
      await runtime
        .call("core:put", [await parsed("{}"), str("k"), bytes(Uint8Array.from([1]))])
        .then(top),
    );
    expect(code(r)).toBe("E_TYPE");
  });
});

describe("value:to-json, value:from-json", () => {
  test("indent", async () => {
    const v = await parsed('{"a":[1,2],"b":{}}');
    expect(text(await runtime.call("value:to-json", [v, int(0)]))).toBe('{"a":[1,2],"b":{}}');
    expect(text(await runtime.call("value:to-json", [v, int(2)]))).toBe(
      '{\n  "a": [\n    1,\n    2\n  ],\n  "b": {}\n}',
    );
  });
  test("a str becomes a quoted JSON string; the indent is 0 to 8", async () => {
    expect(text(await runtime.call("value:to-json", [str('a"b'), int(0)]))).toBe('"a\\"b"');
    expect(code(await runtime.call("value:to-json", [int(1), int(9)]))).toBe("E_PARAM_INVALID");
    expect(code(await runtime.call("value:to-json", [int(1), int(-1)]))).toBe("E_PARAM_INVALID");
    expect(text(await runtime.call("value:to-json", [int(1), int(8)]))).toBe("1");
  });
  test("bytes are E_TYPE", async () => {
    const r = await runtime.call("value:to-json", [bytes(Uint8Array.from([1])), int(0)]);
    expect(code(r)).toBe("E_TYPE");
  });
  test("from-json reads strict JSON", async () => {
    const r = await runtime.call("value:from-json", [str('{"a":[1,2.5,null,true]}')]);
    expect(await compact(r)).toBe('{"a":[1,2.5,null,true]}');
    expect(code(await runtime.call("value:from-json", [str("{a:1}")]))).toBe("E_COERCE");
  });
});

describe("value:keys, value:length", () => {
  const keys = (v: Value) => runtime.call("value:keys", [v]);
  const length = (v: Value) => runtime.call("value:length", [v]);
  test("keys in order, from a record or JSON text", async () => {
    expect(await compact(await keys(await parsed('{"b":1,"a":2,"":3}')))).toBe('["b","a",""]');
    expect(await compact(await keys(str('{"z":0,"y":1}')))).toBe('["z","y"]');
    expect(await compact(await keys(await parsed("{}")))).toBe("[]");
  });
  test("keys of a non-object is E_TYPE, JSON null included", async () => {
    for (const v of [await parsed("[1]"), await parsed("null"), int(3), str("5"), str("[1]")]) {
      expect(code(await keys(v)), JSON.stringify(v)).toBe("E_TYPE");
    }
  });
  test("length of a list, a record and JSON text", async () => {
    expect(top(await length(list([int(1), int(2)])))).toEqual(int(2));
    expect(top(await length(await parsed('{"a":1,"b":2,"c":3}')))).toEqual(int(3));
    expect(top(await length(str("[1,2,3,4]")))).toEqual(int(4));
    expect(top(await length(str("{}")))).toEqual(int(0));
    expect(top(await length(list([])))).toEqual(int(0));
  });
  test("length of a scalar, a JSON string or null is E_TYPE", async () => {
    expect(code(await length(int(3)))).toBe("E_TYPE");
    expect(code(await length(await parsed("null")))).toBe("E_TYPE");
    expect(code(await length(str('"abc"')))).toBe("E_TYPE");
    expect(code(await length(str("12")))).toBe("E_TYPE");
    expect(code(await length(bool(true)))).toBe("E_TYPE");
  });
});

describe("the ops are in the catalogue and chain in a pipeline", () => {
  const cat = buildCatalogue(assembleRuntime(bundle));
  const byName = new Map(cat.ops.map((o) => [o.qname, o]));

  test("six ops with one output", () => {
    for (const n of ["get", "to-text", "to-json", "from-json", "keys", "length"]) {
      const o = byName.get(`value:${n}`);
      expect(o, n).toBeDefined();
    }
    expect(byName.get("value:get")?.input).toBe("any");
    expect(byName.get("value:get")?.output).toBe("any");
    expect(byName.get("value:to-text")?.input).toBe("any");
    expect(byName.get("value:to-text")?.output).toBe("str");
    expect(byName.get("value:to-json")?.output).toBe("str");
    expect(byName.get("value:from-json")?.input).toBe("str");
    expect(byName.get("value:from-json")?.output).toBe("any");
    expect(byName.get("value:keys")?.output).toBe("list");
    expect(byName.get("value:length")?.output).toBe("int");
  });

  const mine = `IN: mine
: solved ( bytes -- record )
  "Builds a record." doc
  "Test" category
  drop { { "key" "KEY" } { "plaintext" "hello world" } { "seed" 7 } } >record ;
`;
  const ascii = (t: string) => Uint8Array.from([...t].map((c) => c.charCodeAt(0)));
  const step = (op: string, params: Record<string, unknown> = {}) => ({ kind: "op", op, params });

  async function bake(steps: unknown[], input: string, withMine = false) {
    const baker = createInProcessBaker({ loadBundle: loadBundleNode });
    await baker.init(
      withMine ? { vocabs: "all", units: [{ name: "mine.fth", source: mine }] } : { vocabs: "all" },
    );
    const r = await baker.bake({ forge: 1, steps } as never, ascii(input), {
      trust: "trusted",
      pins: "ignore",
    });
    await baker.dispose();
    return r;
  }

  test("JSON text, then value:get, then text:upper", async () => {
    const r = await bake(
      [step("value:get", { path: "items[1].name" }), step("text:upper")],
      '{"items":[{"name":"ann"},{"name":"bob"}]}',
    );
    if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
    expect(r.output).toEqual({ kind: "str", text: "BOB" });
  });

  test("a record built in FL, then value:get of one field, then text:upper", async () => {
    const r = await bake(
      [step("mine:solved"), step("value:get", { path: "plaintext" }), step("text:upper")],
      "",
      true,
    );
    if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
    expect(r.output).toEqual({ kind: "str", text: "HELLO WORLD" });
  });

  test("a record, then value:get of a number, then value:to-text", async () => {
    const r = await bake(
      [step("mine:solved"), step("value:get", { path: "seed" }), step("value:to-text")],
      "",
      true,
    );
    if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
    expect(r.output).toEqual({ kind: "str", text: "7" });
  });
});

describe("large inputs", () => {
  test(
    "a 64 KiB JSON text is read once and a field taken from it",
    { timeout: 60_000 },
    async () => {
      const rows = Array.from({ length: 1500 }, (_, i) => ({
        id: i,
        name: `row-${i}`,
        tags: ["a", "b"],
      }));
      const doc = JSON.stringify({ rows });
      expect(doc.length).toBeGreaterThan(60_000);
      const r = await runtime.call(
        "value:get",
        [str(doc), str("rows[-1].name"), str("error"), str("")],
        {
          limits: { maxSteps: 100_000 },
        } as never,
      );
      expect(text(r)).toBe("row-1499");
      expect(top(await runtime.call("value:length", [str(JSON.stringify(rows))]))).toEqual(
        int(1500),
      );
    },
  );

  test(
    "a path of 500 segments walks a deep list, and one over 4096 characters is refused",
    { timeout: 60_000 },
    async () => {
      const depth = 500;
      const doc = "[".repeat(depth) + "7" + "]".repeat(depth);
      const path = "[0]".repeat(depth);
      expect(path.length).toBeLessThanOrEqual(4096);
      expect(
        await compact(
          await runtime.call("value:get", [str(doc), str(path), str("error"), str("")]),
        ),
      ).toBe("7");
      const r = await runtime.call("value:get", [
        str(doc),
        str("[0]".repeat(1366)),
        str("error"),
        str(""),
      ]);
      expect(code(r)).toBe("E_PARAM_INVALID");
    },
  );
});
