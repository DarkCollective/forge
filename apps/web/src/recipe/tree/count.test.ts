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
// RL4: which Tree nodes offer Count rows (R8, RELIX.md RQ2).
import type { BakeResult } from "@forge/worker";
import { describe, expect, it } from "vitest";
import { nodeCountOffer } from "./count.js";

const result = (steps: { path: string; out?: { tag: string; kind?: string } }[]): BakeResult =>
  ({ ok: true, steps }) as unknown as BakeResult;

const baked = result([
  { path: "/steps/0", out: { tag: "ext", kind: "table" } },
  { path: "/steps/1", out: { tag: "ext", kind: "relation" } },
  { path: "/steps/2", out: { tag: "bytes" } },
  { path: "/steps/3" },
]);

describe("nodeCountOffer", () => {
  it("offers a count for a step that left a lazy query", () => {
    expect(nodeCountOffer(baked, false, "/steps/1")).toEqual({
      path: "/steps/1",
      kind: "relation",
    });
  });

  it("offers none for a table (its rows are known), for bytes, or for a step that left nothing", () => {
    expect(nodeCountOffer(baked, false, "/steps/0")).toBeNull();
    expect(nodeCountOffer(baked, false, "/steps/2")).toBeNull();
    expect(nodeCountOffer(baked, false, "/steps/3")).toBeNull();
    expect(nodeCountOffer(baked, false, "/steps/9")).toBeNull();
  });

  it("offers none before a run, or when the pipeline has changed since it", () => {
    expect(nodeCountOffer(null, false, "/steps/1")).toBeNull();
    expect(nodeCountOffer(baked, true, "/steps/1")).toBeNull();
  });
});
