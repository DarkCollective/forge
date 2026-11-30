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

// The parameter helper of demo-tally: the live check agrees with the worker's fromText, and positions are in code points.
import { describe, expect, test } from "vitest";
import { columnOf, createTallyHelper } from "./helper.js";
import { demoTallyKind } from "./kinds/demo-tally/kind.js";

const ctx = { op: "demo:merge", param: "extra" };
const helper = createTallyHelper();

describe("the demo-tally helper", () => {
  test("is the helper of its kind", () => {
    expect(helper.kind).toBe("demo-tally");
  });

  test("accepts the empty text and a tally", () => {
    expect(helper.check("", ctx)).toEqual({ ok: true });
    expect(helper.check("41=3,42=1", ctx)).toEqual({ ok: true });
  });

  test("a bad text is refused with a message and a 1-based position", () => {
    expect(helper.check("41=3, 42=1", ctx)).toEqual({
      ok: false,
      message: "expected a hex digit of the byte value, found ' '",
      line: 1,
      column: 6,
    });
    const end = helper.check("41=", ctx);
    expect(end).toMatchObject({ ok: false, column: 4 });
  });

  test("the check and the kind's fromText agree on every text", () => {
    const texts = [
      "",
      "41=3",
      "41=3,",
      "zz",
      "41=0",
      "42=1,41=1",
      "4A=1",
      "41=1 ",
      "\ud800=1",
      "41=١",
    ];
    for (const text of texts) {
      let accepted = true;
      try {
        demoTallyKind.fromText?.(text);
      } catch {
        accepted = false;
      }
      expect(helper.check(text, ctx).ok, JSON.stringify(text)).toBe(accepted);
    }
  });

  test("a column counts code points, not UTF-16 units", () => {
    expect(columnOf("ab", 1)).toBe(2);
    expect(columnOf("\u{1f600}x", 2)).toBe(2);
    expect(helper.check("\u{1f600}", ctx)).toMatchObject({ ok: false, column: 1 });
    expect(helper.check("41=3,\u{1f600}", ctx)).toMatchObject({ ok: false, column: 6 });
  });

  test("tidy writes the canonical spelling and leaves a bad text alone", () => {
    expect(helper.tidy?.("4A=2,FF=1", ctx)).toBe("4a=2,ff=1");
    expect(helper.tidy?.("41=3, 42=1", ctx)).toBe("41=3, 42=1");
  });
});
