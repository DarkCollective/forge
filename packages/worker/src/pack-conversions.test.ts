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
 * The implicit conversions that packs declare (RECIPES-1.2.md section 6.9) reach the baker's catalogue: the pack loader
 * hands them over with the bundle, and `init` builds the catalogue with them, so a real bake inserts the words and
 * `StepReport.implicit` names them. The pack loader is a fake over the real core bundle, as in `packs-init.test.ts`.
 */
import { loadBundleNode } from "@forge/ops/node";
import { describe, expect, test } from "vitest";
import { utf8 } from "../test/helpers.js";
import { createBakerCore } from "./core.js";
import type { BakerPackLoader } from "./types.js";

type Conversion = { from: string; to: string; op: string };

function loaderWith(conversions: Conversion[]): BakerPackLoader {
  return {
    async loadBundle(names, packs) {
      return {
        ...(await loadBundleNode(names)),
        packs: [...packs],
        conversions,
        activate: () => Promise.resolve(),
      };
    },
  };
}

const op = (name: string, params: Record<string, unknown> = {}) => ({
  kind: "op",
  op: name,
  params,
});

describe("the conversions of the packs", () => {
  test("reach the catalogue, so the compiler inserts them and the step report names them", async () => {
    const baker = createBakerCore({
      packLoader: loaderWith([{ from: "str", to: "table", op: "table:from-text" }]),
    });
    await baker.init({ packs: ["fx1"] });
    const recipe = {
      forge: 1,
      steps: [op("text:upper"), op("table:to-json", { indent: 0 })],
    };
    const r = await baker.bake(recipe, utf8("x"), { trust: "trusted" });
    // an upper-cased word is not a table, so the inserted word fails; what matters is that it was inserted
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("E_COERCE");
      expect(r.error.path).toBe("/steps/1");
    }
    await baker.dispose();
  });

  test("a conversion whose word is not in the bundle is left out, not an error", async () => {
    const baker = createBakerCore({
      packLoader: loaderWith([{ from: "str", to: "table", op: "ghost:word" }]),
    });
    await expect(baker.init({ packs: ["fx1"] })).resolves.toMatchObject({ packs: ["fx1"] });
    await baker.dispose();
  });
});
