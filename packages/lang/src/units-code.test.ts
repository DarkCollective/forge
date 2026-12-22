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
 * `E_UNITS` (MD15, work package M1.6): the code exists, a pack method can throw it, and `try` catches it.
 */
import { describe, expect, test } from "vitest";
import { ForgeError, isCatchable } from "./errors.js";
import { ext, registerExtKind } from "./ext.js";
import type { ExtKind } from "./ext.js";
import { definePrimitive } from "./primitives.js";
import { createRuntime } from "./runtime.js";
import { int } from "./values.js";

/** `un-q`: payload a dimension string; `+` of two different dimensions throws `E_UNITS`. */
const q: ExtKind<string> = {
  kind: "un-q",
  equals: (a, b) => a === b,
  sizeOf: () => 16,
  toText: (p) => String(p),
  methods: {
    "+": ([a, b]) => {
      const [x, y] = [a, b].map((v) => (v as { v: string }).v) as [string, string];
      if (x !== y) {
        throw new ForgeError({
          code: "E_UNITS",
          message: "dimension mismatch",
          detail: { dimension: [x, y] },
        });
      }
      return ext("un-q", x);
    },
  },
};
registerExtKind(q);

const rt = () =>
  createRuntime({
    primitives: [
      definePrimitive("un", "m", "( -- ext{un-q} )", () => "L"),
      definePrimitive("un", "s", "( -- ext{un-q} )", () => "T"),
    ],
  });

describe("E_UNITS", () => {
  test("is a catchable code", () => {
    expect(isCatchable("E_UNITS")).toBe(true);
  });

  test("a pack method throws it with its detail", async () => {
    const r = await rt().run("un:m un:s +");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("E_UNITS");
    expect(r.error.detail).toEqual({ dimension: ["L", "T"] });
  });

  test("try catches it", async () => {
    const r = await rt().run("[ un:m un:s + ] [ drop 7 ] try");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.stack).toEqual([int(7)]);
  });

  test("matching dimensions do not throw", async () => {
    expect((await rt().run("un:m un:m +")).ok).toBe(true);
  });
});
