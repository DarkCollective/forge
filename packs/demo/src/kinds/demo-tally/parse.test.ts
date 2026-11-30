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

// The shared parser of the demo kind: the text form, its errors with offsets, and the pure helpers.
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { MAX_COUNT, addCounts, countBytes, formatTally, parseTally, sameCounts } from "./parse.js";
import type { TallyCounts } from "./parse.js";

const ok = (text: string): TallyCounts => {
  const r = parseTally(text);
  if (!r.ok) throw new Error(`${text}: ${r.message}`);
  return r.counts;
};
const bad = (text: string): { offset: number; message: string } => {
  const r = parseTally(text);
  if (r.ok) throw new Error(`${text} should not parse`);
  return r;
};

describe("parseTally", () => {
  test("the empty text is the empty tally", () => {
    expect(ok("")).toEqual([]);
  });

  test("entries are read in order, either case of hex", () => {
    expect(ok("41=3,42=1")).toEqual([
      [0x41, 3],
      [0x42, 1],
    ]);
    expect(ok("4A=2,ff=10")).toEqual([
      [0x4a, 2],
      [0xff, 10],
    ]);
    expect(ok("00=1")).toEqual([[0, 1]]);
  });

  test("the text of what was read is the canonical text", () => {
    for (const text of [
      "",
      "00=1",
      "41=3,42=1",
      "61=1,62=1,66=1,6f=2,72=1",
      "ff=9007199254740991",
    ]) {
      expect(formatTally(ok(text))).toBe(text);
    }
    expect(formatTally(ok("4A=2"))).toBe("4a=2");
  });

  test.each([
    ["z", 0, "hex digit"],
    ["4", 1, "end of the text"],
    ["4z=1", 1, "'z'"],
    ["41", 2, "expected '='"],
    ["41:3", 2, "expected '='"],
    ["41=", 3, "expected a count"],
    ["41=x", 3, "expected a count"],
    ["41=0", 3, "at least 1"],
    ["41=3,", 5, "end of the text"],
    ["41=3,,42=1", 5, "hex digit"],
    ["41=3 ", 4, "expected ','"],
    ["41=3, 42=1", 5, "' '"],
    ["41=3;42=1", 4, "expected ','"],
    ["41=3,41=1", 5, "twice"],
    ["42=1,41=1", 5, "ascending"],
    ["41=9007199254740992", 3, "too large"],
  ])("%j is refused at offset %i", (text, offset, part) => {
    const r = bad(text);
    expect(r.offset).toBe(offset);
    expect(r.message).toContain(part);
  });

  test("no input crashes it, and what it refuses is refused with an offset inside the text", () => {
    const pieces = ["4", "1", "=", ",", "a", "F", "9", " ", "\u{1f600}", "\ud800", "z", "\n"];
    let seed = 12345;
    const next = (n: number): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    for (let k = 0; k < 2000; k++) {
      let text = "";
      for (let i = next(12); i > 0; i--) text += pieces[next(pieces.length)];
      const r = parseTally(text);
      if (r.ok) expect(parseTally(formatTally(r.counts))).toEqual(r);
      else expect(r.offset).toBeLessThanOrEqual(text.length);
    }
  });
});

describe("countBytes, addCounts and sameCounts", () => {
  test("counts the byte values in ascending order", () => {
    expect(formatTally(countBytes(new TextEncoder().encode("foobar")))).toBe(
      "61=1,62=1,66=1,6f=2,72=1",
    );
    expect(countBytes(new Uint8Array(0))).toEqual([]);
    expect(formatTally(countBytes(Uint8Array.of(255, 0, 255)))).toBe("00=1,ff=2");
  });

  test("adds counts, merging the two ascending lists", () => {
    expect(formatTally(addCounts(ok("41=3,43=1"), ok("42=2,43=4,44=1")))).toBe(
      "41=3,42=2,43=5,44=1",
    );
    expect(addCounts([], [])).toEqual([]);
    expect(formatTally(addCounts(ok("41=1"), []))).toBe("41=1");
    expect(formatTally(addCounts([], ok("41=1")))).toBe("41=1");
  });

  test("a sum beyond the largest exact count is a RangeError", () => {
    expect(() => addCounts([[1, MAX_COUNT]], [[1, 1]])).toThrow(RangeError);
  });

  test("sameCounts compares entries", () => {
    expect(sameCounts(ok("41=1"), ok("41=1"))).toBe(true);
    expect(sameCounts(ok("41=1"), ok("41=2"))).toBe(false);
    expect(sameCounts(ok("41=1"), ok("42=1"))).toBe(false);
    expect(sameCounts(ok("41=1"), ok("41=1,42=1"))).toBe(false);
  });
});

describe("the parser module is dependency-free (X0 R6)", () => {
  test("it imports nothing", () => {
    const source = readFileSync(new URL("./parse.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).not.toMatch(/\bimport\s*\(/);
    expect(source).not.toMatch(/\brequire\s*\(/);
  });
});
