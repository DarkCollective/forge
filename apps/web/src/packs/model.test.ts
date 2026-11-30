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
import { fakePack } from "./fixtures.js";
import {
  createPackIndex,
  dependentsClosure,
  dependencyOrder,
  grantGap,
  offeredGrant,
  requiredClosure,
  resolvePacks,
} from "./model.js";
import type { PackRecord, PacksDoc } from "./store.js";

const record = (over: Partial<PackRecord> = {}, pack = fakePack({ id: "a" })): PackRecord => ({
  enabled: true,
  version: pack.version,
  granted: offeredGrant(pack),
  at: 1,
  ...over,
});
const doc = (packs: Record<string, PackRecord>, pending: string | null = null): PacksDoc => ({
  v: 1,
  packs,
  pending,
});

describe("resolvePacks", () => {
  const a = fakePack({ id: "a" });
  const b = fakePack({ id: "b", requires: ["a"] });

  it("has every pack off by default (PQ1)", () => {
    const r = resolvePacks({ packs: [a, b], doc: doc({}), failed: new Set() });
    expect(r.status).toEqual({ a: "off", b: "off" });
    expect(r.enabled).toEqual([]);
  });

  it("turns on an enabled pack whose grant covers the build, dependencies first", () => {
    const r = resolvePacks({
      packs: [b, a],
      doc: doc({ a: record({}, a), b: record({}, b) }),
      failed: new Set(),
    });
    expect(r.status).toEqual({ a: "on", b: "on" });
    expect(r.enabled).toEqual(["a", "b"]);
  });

  it("treats a disabled record as off", () => {
    const r = resolvePacks({
      packs: [a],
      doc: doc({ a: record({ enabled: false }, a) }),
      failed: new Set(),
    });
    expect(r.status.a).toBe("off");
  });

  it("is needs-review when the build asks for more than was granted, and the pack is not enabled", () => {
    const wider = fakePack({ id: "a", effects: ["+media"], csp: { "media-src": ["blob:"] } });
    const r = resolvePacks({
      packs: [wider],
      doc: doc({ a: record({ granted: { effects: [], csp: {} } }) }),
      failed: new Set(),
    });
    expect(r.status.a).toBe("needs-review");
    expect(r.enabled).toEqual([]);
    expect(grantGap(wider, { effects: [], csp: {} })).toEqual({
      effects: ["+media"],
      csp: ["media-src blob:"],
    });
  });

  it("does not need review for a new version with the same grant", () => {
    const r = resolvePacks({
      packs: [fakePack({ id: "a", version: "0.2.0" })],
      doc: doc({ a: record({ version: "0.1.0" }) }),
      failed: new Set(),
    });
    expect(r.status.a).toBe("on");
  });

  it("is unavailable for a record of a pack that this build does not have", () => {
    const r = resolvePacks({
      packs: [a],
      doc: doc({ ghost: record({}) }),
      failed: new Set(),
    });
    expect(r.status.ghost).toBe("unavailable");
    expect(r.enabled).toEqual([]);
  });

  it("is failed for a pack in the failed set, and blocks what requires it", () => {
    const r = resolvePacks({
      packs: [a, b],
      doc: doc({ a: record({}, a), b: record({}, b) }),
      failed: new Set(["a"]),
    });
    expect(r.status).toEqual({ a: "failed", b: "blocked" });
    expect(r.enabled).toEqual([]);
  });

  it("is blocked when a required pack is off, all the way down a chain", () => {
    const c = fakePack({ id: "c", requires: ["b"] });
    const r = resolvePacks({
      packs: [a, b, c],
      doc: doc({ b: record({}, b), c: record({}, c) }),
      failed: new Set(),
    });
    expect(r.status).toEqual({ a: "off", b: "blocked", c: "blocked" });
  });
});

describe("closures", () => {
  const a = fakePack({ id: "a" });
  const b = fakePack({ id: "b", requires: ["a"] });
  const c = fakePack({ id: "c", requires: ["b"] });
  const d = fakePack({ id: "d" });
  it("requiredClosure lists a pack and what it needs, dependencies first", () => {
    expect(requiredClosure([c, d, b, a], "c")).toEqual(["a", "b", "c"]);
    expect(requiredClosure([a], "zzz")).toEqual([]);
  });
  it("dependentsClosure lists a pack and the packs that need it", () => {
    expect(dependentsClosure([a, b, c, d], "a")).toEqual(["a", "b", "c"]);
    expect(dependentsClosure([a, b, c, d], "d")).toEqual(["d"]);
  });
  it("dependencyOrder puts each pack after what it requires", () => {
    expect(dependencyOrder([c, b, a], new Set(["a", "c", "b"]))).toEqual(["a", "b", "c"]);
  });
});

describe("createPackIndex", () => {
  it("maps non-internal vocabularies of every pack and carries the enabled set", () => {
    const a = fakePack({ id: "a", vocab: "av" });
    const hidden = { ...fakePack({ id: "h" }), vocabularies: [{ name: "hv", internal: true }] };
    const index = createPackIndex([a, hidden], new Set(["a"]));
    expect(index.vocabs.get("av")).toBe("a");
    expect(index.vocabs.has("hv")).toBe(false);
    expect(index.enabled.has("a")).toBe(true);
  });
});
