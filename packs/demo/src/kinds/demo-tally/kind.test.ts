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

// The kind's conformance (X1): sizeOf is stable and at least the payload, equals, the text round trip, fromText's
// E_COERCE with an offset, the view, and a module evaluated twice.
import { ForgeError, ext, extText, getExtKind, registerExtKind } from "@forge/lang";
import { describe, expect, test } from "vitest";
import { demoTallyKind, payloadOf } from "./kind.js";
import type { TallyPayload, TallyView } from "./kind.js";
import { countBytes } from "./parse.js";

const from = (text: string): TallyPayload => demoTallyKind.fromText?.(text) as TallyPayload;

describe("the demo-tally kind", () => {
  test("its name is the one the manifest owns", () => {
    expect(demoTallyKind.kind).toBe("demo-tally");
  });

  test("toText and fromText round trip", () => {
    for (const text of ["", "00=1", "41=3,42=1", "61=1,62=1,66=1,6f=2,72=1"]) {
      expect(demoTallyKind.toText(from(text), 1000)).toBe(text);
    }
  });

  test("toText cuts at max with ... and never goes over", () => {
    const p = from("41=3,42=1,43=7");
    expect(demoTallyKind.toText(p, 8)).toBe("41=3,...");
    expect(demoTallyKind.toText(p, 3)).toBe("41=");
    expect(demoTallyKind.toText(p, 0)).toBe("");
    expect(demoTallyKind.toText(p, 14)).toBe("41=3,42=1,43=7");
    for (let max = 0; max < 20; max++) {
      expect(demoTallyKind.toText(p, max).length).toBeLessThanOrEqual(max);
    }
  });

  test("equals compares the counts", () => {
    expect(demoTallyKind.equals(from("41=1"), from("41=1"))).toBe(true);
    expect(demoTallyKind.equals(from("41=1"), from("41=2"))).toBe(false);
    expect(demoTallyKind.equals(from(""), from(""))).toBe(true);
  });

  test("sizeOf is stable, at least the payload and does not look at the counts", () => {
    const small = from("41=1");
    const wide = payloadOf(countBytes(Uint8Array.from({ length: 256 }, (_v, i) => i)));
    expect(demoTallyKind.sizeOf(small)).toBe(demoTallyKind.sizeOf(small));
    expect(demoTallyKind.sizeOf(wide)).toBeGreaterThan(demoTallyKind.sizeOf(small));
    // 256 entries of two numbers (8 bytes each) and the object, at the least
    expect(demoTallyKind.sizeOf(wide)).toBeGreaterThanOrEqual(256 * 16);
    expect(demoTallyKind.sizeOf(from(""))).toBeGreaterThan(0);
  });

  test("fromText refuses a bad text with E_COERCE and the offset", () => {
    for (const [text, offset] of [
      ["41=3, 42=1", 5],
      ["zz=1", 0],
      ["41=0", 3],
    ] as const) {
      let error: unknown;
      try {
        demoTallyKind.fromText?.(text);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(ForgeError);
      const e = error as ForgeError;
      expect(e.code).toBe("E_COERCE");
      expect(e.detail["offset"]).toBe(offset);
      expect(e.detail["to"]).toBe("demo-tally");
    }
  });

  test("a payload is frozen, so a value cannot change under its holder", () => {
    const p = from("41=3");
    expect(Object.isFrozen(p)).toBe(true);
    expect(Object.isFrozen(p.counts)).toBe(true);
    expect(Object.isFrozen(p.counts[0])).toBe(true);
  });

  test("view gives the first rows and the totals of the whole tally", () => {
    const p = from("41=3,42=1,43=7");
    const view = demoTallyKind.view?.(p, { maxRows: 2 }) as TallyView;
    expect(view).toEqual({
      rows: [
        [0x41, 3],
        [0x42, 1],
      ],
      distinct: 3,
      total: 11,
    });
    expect((demoTallyKind.view?.(p, { maxRows: 0 }) as TallyView).rows).toEqual([]);
    expect(structuredClone(view)).toEqual(view);
  });

  test("registering twice leaves one working kind, and ext values use it", () => {
    registerExtKind(demoTallyKind);
    registerExtKind(demoTallyKind);
    expect(getExtKind("demo-tally")).toBe(demoTallyKind);
    expect(extText("demo-tally", from("41=3"))).toBe("41=3");
    expect(ext("demo-tally", from("41=3")).tag).toBe("ext");
  });
});
