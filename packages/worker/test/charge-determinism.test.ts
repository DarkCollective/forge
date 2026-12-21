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

// L8/L10 follow-up (LANGUAGE-0.3.md section 11): a primitive that charges in a loop stops with
// E_LIMIT_STEPS at the same step count in a real worker thread and in the calling thread.
// The fixture is a data: module (a primitive module is plain data), so no other file changes.
import { afterEach, describe, expect, test } from "vitest";
import { loadBundleNode } from "@forge/ops/node";
import { withPrimitiveModules } from "../src/extra.js";
import { createNodeWorkerHost } from "../src/host-node.js";
import { createBakerClient, createInProcessBaker } from "../src/index.js";
import type { BakeResult, BakerClient } from "../src/index.js";
import { utf8 } from "./helpers.js";

const SOURCE = `export const primitives = [{
  vocab: "chg",
  name: "burn",
  effect: "( bytes -- bytes )",
  doc: "Charges one step in a loop, forever (test fixture).",
  category: "Test",
  fn(data, ctx) {
    for (;;) ctx.charge(1);
  },
}];`;
const CHARGE_URL = `data:text/javascript,${encodeURIComponent(SOURCE)}`;

const recipe = { forge: 1, steps: [{ kind: "op", op: "chg:burn" }] };
const MAX_STEPS = 5000;

function failure(r: BakeResult) {
  if (r.ok) throw new Error("expected a failure");
  return r.error;
}

const clients: BakerClient[] = [];
afterEach(async () => {
  for (const c of clients.splice(0)) await c.dispose();
});

describe("a primitive that charges in a loop", () => {
  test(
    "stops at the same step count in a worker thread and in Node",
    { timeout: 40_000 },
    async () => {
      const inProcess = createInProcessBaker({
        loadBundle: withPrimitiveModules(loadBundleNode, [CHARGE_URL]),
      });
      await inProcess.init();
      const local = failure(
        await inProcess.bake(recipe, utf8("x"), { limits: { maxSteps: MAX_STEPS } }),
      );

      const client = createBakerClient({
        host: () => createNodeWorkerHost({ extraPrimitiveModules: [CHARGE_URL] }),
      });
      clients.push(client);
      await client.init();
      const remote = failure(
        await client.bake(recipe, utf8("x"), { limits: { maxSteps: MAX_STEPS } }),
      );

      expect(local.code).toBe("E_LIMIT_STEPS");
      expect(remote.code).toBe("E_LIMIT_STEPS");
      expect(local.detail).toMatchObject({ limit: MAX_STEPS });
      expect(remote.detail).toEqual(local.detail);
      expect(typeof (local.detail as { value?: unknown }).value).toBe("number");
    },
  );
});
