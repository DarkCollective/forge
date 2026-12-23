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
import { describe, expect, it } from "vitest";
import type { ParamHelper } from "../packs/page-types.js";
import { completesWith } from "./complete-label.js";

const helper = (more: Record<string, unknown> = {}): ParamHelper =>
  ({
    kind: "x",
    check: () => ({ ok: true }),
    complete: () => [],
    ...more,
  }) as ParamHelper;

describe("completesWith", () => {
  it("is none without a helper or without completion", () => {
    expect(completesWith(undefined)).toEqual({ kind: "none" });
    expect(completesWith({ kind: "x", check: () => ({ ok: true }) })).toEqual({ kind: "none" });
    expect(
      completesWith({ kind: "x", check: () => ({ ok: true }), completeLabel: "Functions" }),
    ).toEqual({ kind: "none" });
  });

  it("is columns without a label", () => {
    expect(completesWith(helper())).toEqual({ kind: "columns" });
  });

  it("takes a label of 1 to 40 characters", () => {
    for (const label of ["F", "Functions", "<b>x</b>", "a".repeat(40), "\u{1F600}".repeat(40)]) {
      expect(completesWith(helper({ completeLabel: label }))).toEqual({ kind: "labelled", label });
    }
  });

  it("treats anything else as absent", () => {
    for (const label of ["", "   ", "a".repeat(41), 7, null, {}, ["Units"]]) {
      expect(completesWith(helper({ completeLabel: label }))).toEqual({ kind: "columns" });
    }
  });
});
