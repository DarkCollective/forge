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
 * RECIPES.md section 5.3, "Data into text": a real bake of pipelines in which a text op receives a value that is not
 * text. The compiler inserts `recipe:as-data`; a str or bytes value goes through it unchanged.
 */
import { loadBundleNode } from "@forge/ops/node";
import { afterAll, describe, expect, test } from "vitest";
import { utf8 } from "../test/helpers.js";
import { createBakerCore } from "./core.js";
import type { BakeResult } from "./types.js";

const T = { trust: "trusted", pins: "ignore" } as const;
const op = (name: string, params?: Record<string, unknown>) => ({
  kind: "op",
  op: name,
  ...(params === undefined ? {} : { params }),
});
const rec = (...steps: unknown[]) => ({ forge: 1, steps });
const get = (path: string) => op("value:get", { path });

const baker = createBakerCore({ loadBundle: loadBundleNode });
await baker.init();
afterAll(() => baker.dispose());

function out(r: BakeResult): string {
  if (!r.ok) throw new Error(`expected success, got ${r.error.code}: ${r.error.message}`);
  if (r.output.kind === "str") return r.output.text;
  if (r.output.kind !== "bytes") throw new Error(`expected text, got ${r.output.kind}`);
  return new TextDecoder().decode(r.output.bytes);
}

describe("recipe:as-data in a real bake", () => {
  test("a number from value:get gives its text to a text op", async () => {
    const r = await baker.bake(rec(get("a"), op("text:upper")), utf8('{"a": 2.5}'), T);
    expect(out(r)).toBe("2.5");
    const i = await baker.bake(rec(get("a"), op("text:upper")), utf8('{"a": 12}'), T);
    expect(out(i)).toBe("12");
    const b = await baker.bake(rec(get("a"), op("text:upper")), utf8('{"a": true}'), T);
    expect(out(b)).toBe("TRUE");
  });

  test("a record from value:get gives its compact JSON to a text op", async () => {
    const r = await baker.bake(
      rec(get("a"), op("text:lower")),
      utf8('{"a": { "B": ["X", 1] }}'),
      T,
    );
    expect(out(r)).toBe('{"b":["x",1]}');
    const list = await baker.bake(rec(op("value:from-json"), op("text:lower")), utf8('[ "A" ]'), T);
    expect(out(list)).toBe('["a"]');
  });

  test("a str that value:get returns passes through unchanged", async () => {
    const r = await baker.bake(rec(get("a"), op("text:upper")), utf8('{"a": "h\\u00e9llo"}'), T);
    expect(out(r)).toBe("HÉLLO");
  });

  test("a container receives the JSON text of a record", async () => {
    const r = await baker.bake(
      rec(get("a"), { kind: "repeat", times: 1, steps: [op("text:upper")] }),
      utf8('{"a": {"b": 1}}'),
      T,
    );
    expect(out(r)).toBe('{"B":1}');
  });

  test("binary data in a bytes to bytes pipeline is unchanged", async () => {
    const hex = "ff00fe80";
    const r = await baker.bake(
      rec(op("hex:decode"), op("hex:encode", { case: "lower", delimiter: "none" })),
      utf8(hex),
      T,
    );
    expect(out(r)).toBe(hex);
    const raw = await baker.bake(rec(op("hex:decode")), utf8(hex), T);
    if (!raw.ok || raw.output.kind !== "bytes") throw new Error("expected bytes");
    expect(Array.from(raw.output.bytes)).toEqual([0xff, 0x00, 0xfe, 0x80]);
  });

  test("a step that needs no conversion has no implicit line", async () => {
    const r = await baker.bake(rec(op("text:upper")), utf8("abc"), T);
    expect(out(r)).toBe("ABC");
  });
});
