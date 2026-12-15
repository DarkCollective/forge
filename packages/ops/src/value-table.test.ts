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
 * Tests for a table read by the `value` ops (value:get, value:keys, value:length, value:to-text, value:to-json), and
 * for the table ops that make and read a list of records (table:to-records, table:from-records). A table reads as the
 * list of records `table:records` gives; any other ext kind keeps its old behaviour. Expected values are worked out from
 * the rows of the CSV text, not copied from the code under test.
 */
import { createInProcessBaker } from "@forge/worker";
import { ForgeError, ext, registerExtKind, valueHelpers } from "@forge/lang";
import type { ExtKind, Value } from "@forge/lang";
import { describe, expect, test } from "vitest";
import { assembleRuntime } from "./bundle.js";
import { loadBundleNode } from "./sources-node.js";

const { int, num, str, bool, list, record } = valueHelpers;
const NULL = { tag: "ext", kind: "null", v: {} } as Value;
const runtime = assembleRuntime(await loadBundleNode(["value", "csv", "table"]));

type Result = Awaited<ReturnType<typeof runtime.call>>;
const code = (r: Result) => (r.ok ? "ok" : r.error.code);
const top = (r: Result): Value => {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.stack[r.stack.length - 1] as Value;
};
const text = (r: Result) => top(r).v as string;

/** A kind of another sort, to see that only a table is read as records. */
const other: ExtKind<number> = {
  kind: "ext-t-w3a",
  equals: (a, b) => a === b,
  sizeOf: () => 8,
  toText: (n) => `other(${n})`,
  fromText: () => {
    throw new ForgeError({ code: "E_COERCE", message: "no", detail: { offset: 0 } });
  },
};
registerExtKind(other);

const CSV = "id,name,score,ok\r\n1,Ada,1.5,true\r\n2,,2,false\r\n3,Grace,0.25,true\r\n";
const parse = async (data: string): Promise<Value> =>
  top(await runtime.call("csv:parse", [str(data), str(","), str("\r\n"), str('"'), bool(true)]));
const get = (v: Value, path: string) =>
  runtime.call("value:get", [v, str(path), str("error"), str("")]);

describe("closure", () => {
  test("value does not pull the table vocabulary or its bridges", async () => {
    const bundle = await loadBundleNode(["value"]);
    for (const v of ["table", "yaml", "msgpack", "cbor", "avro", "deflate", "list"]) {
      expect(bundle.vocabs, v).not.toContain(v);
    }
    const alone = assembleRuntime(bundle);
    // the primitive is the one of the value vocabulary, and a table made elsewhere reads there
    const t = await parse(CSV);
    expect(code(await alone.call("value:length", [t]))).toBe("ok");
  });
});

describe("value ops on a table", () => {
  test("value:get reads the rows as records", async () => {
    const t = await parse(CSV);
    expect(top(await get(t, "[0].name"))).toEqual(str("Ada"));
    expect(top(await get(t, "[2].name"))).toEqual(str("Grace"));
    expect(top(await get(t, "[-1].id"))).toEqual(int(3));
    expect(top(await get(t, "[0].score"))).toEqual(num(1.5));
    expect(top(await get(t, "[1].ok"))).toEqual(bool(false));
    expect(top(await get(t, "[1].name"))).toEqual(NULL);
    expect(top(await get(t, "[0]"))).toEqual(
      record([
        ["id", int(1)],
        ["name", str("Ada")],
        ["score", num(1.5)],
        ["ok", bool(true)],
      ]),
    );
  });

  test("value:get of the whole table is table:records", async () => {
    const t = await parse(CSV);
    const records = top(await runtime.call("table:records", [t]));
    expect(top(await get(t, ""))).toEqual(records);
    expect(top(await get(t, "$"))).toEqual(records);
    expect(top(await runtime.call("table:to-records", [t]))).toEqual(records);
  });

  test("value:get errors name what failed", async () => {
    const t = await parse(CSV);
    const far = await get(t, "[3].id");
    expect(code(far)).toBe("E_RANGE");
    expect(far.ok ? "" : far.error.message).toContain("no element [3] at $");
    const col = await get(t, "[0].age");
    expect(code(col)).toBe("E_RANGE");
    expect(col.ok ? "" : col.error.message).toContain('no key "age" at $[0]');
    expect(code(await get(t, "name"))).toBe("E_RANGE");
    const dflt = await runtime.call("value:get", [t, str("[9].id"), str("default"), str("none")]);
    expect(top(dflt)).toEqual(str("none"));
  });

  test("value:length counts the rows", async () => {
    expect(top(await runtime.call("value:length", [await parse(CSV)]))).toEqual(int(3));
    expect(top(await runtime.call("value:length", [await parse("a,b\r\n")]))).toEqual(int(0));
  });

  test("value:keys is for a record, so a table has none and a row has its columns", async () => {
    const t = await parse(CSV);
    expect(code(await runtime.call("value:keys", [t]))).toBe("E_TYPE");
    const row = top(await get(t, "[0]"));
    expect(top(await runtime.call("value:keys", [row]))).toEqual(
      list([str("id"), str("name"), str("score"), str("ok")]),
    );
  });

  test("value:to-json and value:to-text are the JSON of table:to-json", async () => {
    const t = await parse(CSV);
    const expected =
      '[{"id":1,"name":"Ada","score":1.5,"ok":true},{"id":2,"name":null,"score":2.0,"ok":false},' +
      '{"id":3,"name":"Grace","score":0.25,"ok":true}]';
    expect(text(await runtime.call("value:to-json", [t, int(0)]))).toBe(expected);
    expect(text(await runtime.call("value:to-text", [t]))).toBe(expected);
    // table:to-json writes the num 2 as 2; the list of records is JSON as the json words write a num (2.0)
    expect(text(await runtime.call("table:to-json", [t, int(0)]))).toBe(
      expected.replace('"score":2.0', '"score":2'),
    );
    expect(text(await runtime.call("value:to-json", [t, int(2)]))).toContain('\n  {\n    "id": 1,');
    expect(text(await runtime.call("value:to-json", [await parse("a,b\r\n"), int(0)]))).toBe("[]");
  });

  test("a table too large for the value limit is E_LIMIT_VALUE", async () => {
    const t = await parse(CSV);
    const r = await runtime.call("value:get", [t, str("[0].id"), str("error"), str("")], {
      limits: { maxValueBytes: 100 },
    });
    expect(code(r)).toBe("E_LIMIT_VALUE");
  });
});

describe("another ext kind", () => {
  const o = ext("ext-t-w3a", 7);
  test("get of the whole value returns it; reading into it is E_RANGE", async () => {
    expect(top(await get(o, ""))).toEqual(o);
    expect(code(await get(o, "[0]"))).toBe("E_RANGE");
    expect(code(await get(o, "name"))).toBe("E_RANGE");
  });
  test("keys, length, to-text and to-json are E_TYPE", async () => {
    expect(code(await runtime.call("value:keys", [o]))).toBe("E_TYPE");
    expect(code(await runtime.call("value:length", [o]))).toBe("E_TYPE");
    expect(code(await runtime.call("value:to-text", [o]))).toBe("E_TYPE");
    expect(code(await runtime.call("value:to-json", [o, int(0)]))).toBe("E_TYPE");
  });
});

describe("table:to-records and table:from-records", () => {
  const records = (...rs: [string, Value][][]): Value => list(rs.map((r) => record(r)));
  const columns = async (t: Value) =>
    top(await runtime.call("table:columns", [t])).v as { v: string }[];
  const types = async (t: Value) => top(await runtime.call("table:types", [t]));

  test("from-records: every key once, first seen first, null for a missing key", async () => {
    const r = await runtime.call("table:from-records", [
      records(
        [
          ["a", int(1)],
          ["b", str("x")],
        ],
        [
          ["b", str("y")],
          ["c", bool(true)],
        ],
        [],
      ),
    ]);
    const t = top(r);
    expect((await columns(t)).map((c) => c.v)).toEqual(["a", "b", "c"]);
    expect(await types(t)).toEqual(list([str("int"), str("str"), str("bool")]));
    expect(top(await runtime.call("table:rows", [t]))).toEqual(
      list([
        list([int(1), str("x"), NULL]),
        list([NULL, str("y"), bool(true)]),
        list([NULL, NULL, NULL]),
      ]),
    );
  });

  test("from-records: types, an int and a num make a num, nulls only make a str", async () => {
    const t = top(
      await runtime.call("table:from-records", [
        records(
          [
            ["n", int(1)],
            ["z", NULL],
          ],
          [
            ["n", num(2.5)],
            ["z", NULL],
          ],
        ),
      ]),
    );
    expect(await types(t)).toEqual(list([str("num"), str("str")]));
  });

  test("from-records: errors", async () => {
    const call = (v: Value) => runtime.call("table:from-records", [v]);
    expect(code(await call(list([int(1)])))).toBe("E_TYPE");
    expect(code(await call(records([["a", list([int(1)])]])))).toBe("E_TYPE");
    expect(code(await call(records([["a", int(1)]], [["a", str("x")]])))).toBe("E_COERCE");
    expect(code(await call(records([["a", int(2n ** 63n)]])))).toBe("E_COERCE");
    expect(code(await call(str("[]")))).toBe("E_TYPE");
    expect(top(await runtime.call("table:count", [top(await call(list([])))]))).toEqual(int(0));
  });

  test("from-records of to-records gives the table back", async () => {
    const t = await parse(CSV);
    const back = top(await runtime.call("table:from-records", [top(await get(t, ""))]));
    expect(top(await runtime.call("table:rows", [back]))).toEqual(
      top(await runtime.call("table:rows", [t])),
    );
    expect(await types(back)).toEqual(await types(t));
  });
});

describe("a bake: CSV text, csv:parse, then a value op", () => {
  const ascii = (t: string) => Uint8Array.from([...t].map((c) => c.charCodeAt(0)));
  const step = (op: string, params: Record<string, unknown> = {}) => ({ kind: "op", op, params });
  const csv = "id,name\n1,Ada\n2,Grace\n3,Alan\n";

  async function bake(...steps: unknown[]) {
    const baker = createInProcessBaker({ loadBundle: loadBundleNode });
    await baker.init({ vocabs: "all" });
    const r = await baker.bake({ forge: 1, steps } as never, ascii(csv), {
      trust: "trusted",
      pins: "ignore",
    });
    await baker.dispose();
    return r;
  }

  test("value:get [1].name is the second row's name", async () => {
    const r = await bake(step("csv:parse"), step("value:get", { path: "[1].name" }));
    if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
    expect(r.output).toMatchObject({ kind: "str", text: "Grace" });
  });

  test("value:length is the number of rows", async () => {
    const r = await bake(step("csv:parse"), step("value:length"));
    if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
    expect(r.output).toMatchObject({ kind: "int", text: "3" });
  });

  test("table:to-records, then value:get, and a text op after it, give the cell", async () => {
    const r = await bake(
      step("csv:parse"),
      step("table:to-records"),
      step("value:get", { path: "[-1].name" }),
      step("text:upper"),
    );
    if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
    expect(r.output).toMatchObject({ kind: "str", text: "ALAN" });
  });
});
