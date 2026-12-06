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
 * The baker's `deny` (PACKS.md sections 6.5 and 6.6, decision PK13): a capability no enabled pack requests is denied, the
 * caller can deny more, and a denied word raises `E_FORBIDDEN` with `detail.effect` and, for a pack's word, `detail.pack`.
 * The pack loader is a fake over the real core bundle plus the fixture vocabulary `fxm`, whose one op carries `+media`.
 */
import type { EffectLabel } from "@forge/lang";
import { loadBundleNode } from "@forge/ops/node";
import { describe, expect, test } from "vitest";
import { utf8 } from "../test/helpers.js";
import { withPrimitiveModules } from "./extra.js";
import { computeDeny, createBakerCore } from "./core.js";
import { isClientMessage } from "./protocol.js";
import type { Baker, BakeResult, BakerPackLoader } from "./types.js";

const MEDIA_URL = new URL("../test/fixtures/media.mjs", import.meta.url).href;
const withMedia = withPrimitiveModules(loadBundleNode, [MEDIA_URL]);

/** A loader that knows the pack `mediapack` (vocabulary `fxm`), which requests `granted`. */
function loader(granted: readonly string[]): BakerPackLoader {
  return {
    async loadBundle(names, packs) {
      const bundle = await withMedia(names);
      const on = packs.includes("mediapack");
      return {
        ...bundle,
        packs: [...packs],
        grants: on ? granted : [],
        vocabPacks: on ? ({ fxm: "mediapack" } as Record<string, string>) : {},
        activate: () => Promise.resolve(),
      };
    },
  };
}

async function make(granted: readonly string[], packs: readonly string[]): Promise<Baker> {
  const baker = createBakerCore({ packLoader: loader(granted) });
  await baker.init({ packs: [...packs] });
  return baker;
}

const recipe = { forge: 1, steps: [{ kind: "op", op: "fxm:grab" }] };

function failure(r: BakeResult) {
  if (r.ok) throw new Error("expected a failure");
  return r.error;
}

describe("computeDeny", () => {
  test("the capabilities nobody granted, plus the caller's, sorted without duplicates", () => {
    expect(computeDeny([])).toEqual(["+media"]);
    expect(computeDeny(["+media"])).toEqual([]);
    expect(computeDeny(["+media"], ["+time", "+random", "+time"])).toEqual(["+random", "+time"]);
    expect(computeDeny([], ["+media"])).toEqual(["+media"]);
    // a label a pack lists that is not a capability grants nothing more
    expect(computeDeny(["+time"])).toEqual(["+media"]);
  });
});

describe("E_FORBIDDEN from the baker", () => {
  test("a pack that requests +media may use it", async () => {
    const baker = await make(["+media"], ["mediapack"]);
    const r = await baker.bake(recipe, utf8("x"), { trust: "trusted" });
    expect(r.ok).toBe(true);
    expect(r.stats.effects).toEqual(["+media"]);
  });

  test("a pack that does not request +media is denied, and the error names the effect and the pack", async () => {
    const baker = await make([], ["mediapack"]);
    const e = failure(await baker.bake(recipe, utf8("x"), { trust: "trusted" }));
    expect(e.code).toBe("E_FORBIDDEN");
    expect(e.word).toBe("fxm:grab");
    expect(e.path).toBe("/steps/0");
    expect(e.detail).toEqual({ effect: "+media", pack: "mediapack" });
  });

  test("with no packs enabled +media is denied too, and there is no pack to name", async () => {
    const baker = await make([], []);
    const e = failure(await baker.bake(recipe, utf8("x"), { trust: "trusted" }));
    expect(e.code).toBe("E_FORBIDDEN");
    expect(e.detail).toEqual({ effect: "+media" });
  });

  test("the caller's deny adds to the grant", async () => {
    const baker = await make(["+media"], ["mediapack"]);
    const e = failure(await baker.bake(recipe, utf8("x"), { trust: "trusted", deny: ["+media"] }));
    expect(e.code).toBe("E_FORBIDDEN");
    expect(e.detail).toEqual({ effect: "+media", pack: "mediapack" });
  });

  test("a base label is denied only when the caller asks", async () => {
    const baker = await make([], []);
    const plain = await baker.bake(
      { forge: 1, steps: [{ kind: "op", op: "hex:encode" }] },
      utf8("x"),
      { trust: "trusted" },
    );
    expect(plain.ok).toBe(true);
    const asked = await baker.bake(
      { forge: 1, steps: [{ kind: "op", op: "hex:encode" }] },
      utf8("x"),
      { trust: "trusted", deny: ["+time", "+async", "+random"] },
    );
    expect(asked.ok).toBe(true);
  });
});

describe("the wire", () => {
  const message = (deny: unknown): unknown => ({
    type: "bake",
    id: 1,
    recipe,
    input: new ArrayBuffer(0),
    options: { deny },
  });

  test("a bake message may carry deny, a list of effect labels", () => {
    const ok: EffectLabel[] = ["+media", "+time"];
    expect(isClientMessage(message(ok))).toBe(true);
    expect(isClientMessage(message([]))).toBe(true);
  });

  test("anything else is refused", () => {
    expect(isClientMessage(message(["+net"]))).toBe(false);
    expect(isClientMessage(message("+media"))).toBe(false);
    expect(isClientMessage(message([1]))).toBe(false);
  });
});
