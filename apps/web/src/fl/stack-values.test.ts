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
import { registerExtKind, type Quotation, type Value } from "@forge/lang";
import { describe, expect, it } from "vitest";
import {
  loadStack,
  MAX_SAVED_CHARS,
  panelOf,
  PANEL_LIMITS,
  saveStack,
  taken,
} from "./stack-values.js";

const int = (v: number | bigint): Value => ({ tag: "int", v });
const str = (v: string): Value => ({ tag: "str", v });

registerExtKind<string>({
  kind: "test-pretty",
  equals: (a, b) => a === b,
  sizeOf: (p) => p.length,
  toText: (p, max) => (p.length > max ? `${p.slice(0, max - 3)}...` : p),
  fromText: (t) => t,
  view: (p) => ({ lines: p.split("/") }),
});
const pretty = (v: string): Value => ({ tag: "ext", kind: "test-pretty", v });

describe("panelOf", () => {
  it("puts level 1, the top, first and gives an expression its lines", () => {
    const panel = panelOf([int(1), pretty("a/b")], 3, 2);
    expect(panel).toEqual({
      levels: [{ text: "a/b", layout: ["a", "b"] }, { text: "1" }],
      depth: 2,
      undo: 3,
      lastArgs: 2,
    });
  });

  it("leaves out a layout of one line, which says no more than the text", () => {
    expect(panelOf([pretty("ab")], 0, 0).levels).toEqual([{ text: "ab" }]);
  });

  it("cuts a deep stack and counts it, and cuts a long value", () => {
    const panel = panelOf(
      [...Array.from({ length: 50 }, (_, i) => int(i)), str("x".repeat(9999))],
      0,
      0,
    );
    expect(panel.levels).toHaveLength(PANEL_LIMITS.levels);
    expect(panel.depth).toBe(51);
    expect(panel.levels[0]?.text.length).toBeLessThanOrEqual(PANEL_LIMITS.chars);
  });

  it("does not show a key", () => {
    const key: Value = { tag: "bytes", v: new Uint8Array([0xde, 0xad]), secret: true };
    expect(panelOf([key], 0, 0).levels[0]?.text).not.toMatch(/dead/i);
  });
});

describe("taken", () => {
  it("is what a line took: the part of the old stack that is not under the new one", () => {
    const [a, b, c] = [int(1), int(2), int(3)];
    expect(taken([a, b, c], [a, int(5)])).toEqual([b, c]);
    expect(taken([a, b], [a, b, c])).toEqual([]);
    expect(taken([a, b], [b, a])).toEqual([a, b]);
  });
});

describe("saveStack and loadStack", () => {
  const values: Value[] = [
    int(-7),
    int(2n ** 80n),
    { tag: "num", v: -0 },
    { tag: "num", v: 0.1 },
    str('a "b"\n\u{1F600}'),
    { tag: "bool", v: false },
    { tag: "bytes", v: new Uint8Array([0, 255]) },
    { tag: "list", v: [int(1), { tag: "list", v: [] }] },
    { tag: "record", v: new Map<string, Value>([["__proto__", int(1)]]) },
    pretty("x/y"),
  ];

  it("gives back every value that text can hold", () => {
    const { data, skipped } = saveStack(values);
    expect(skipped).toBe(0);
    expect(loadStack(data)).toEqual({ stack: values, skipped: 0 });
  });

  it("leaves out keys, quotations and files, also inside a list, and counts them", () => {
    const key: Value = { tag: "bytes", v: new Uint8Array([0xde, 0xad]), secret: true };
    const quot: Value = { tag: "quot", v: {} as Quotation };
    const { data, skipped } = saveStack([int(1), key, quot, { tag: "list", v: [key] }, int(2)]);
    expect(skipped).toBe(3);
    expect(data).not.toContain("dead");
    expect(loadStack(data).stack).toEqual([int(1), int(2)]);
  });

  it("keeps the top of a stack that is too large", () => {
    const big = str("x".repeat(MAX_SAVED_CHARS / 2));
    const { data, skipped } = saveStack([big, big, int(3)]);
    expect(data.length).toBeLessThanOrEqual(MAX_SAVED_CHARS);
    expect(skipped).toBe(1);
    expect(loadStack(data).stack.at(-1)).toEqual(int(3));
  });

  it("reads storage as untrusted: bad entries are left out and nothing throws", () => {
    for (const bad of ["", "{", "null", "{}", "7"]) expect(loadStack(bad).stack).toEqual([]);
    const entries = [
      ["int", "1e3"],
      ["num", ""],
      ["bytes", "abc"],
      ["list", "x"],
      ["record", [["a"]]],
      ["ext", "no-such-kind", "1"],
      ["quot", "x"],
      null,
      ["int", "4"],
    ];
    expect(loadStack(JSON.stringify(entries))).toEqual({ stack: [int(4)], skipped: 8 });
  });
});
