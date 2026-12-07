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
 * The check of a `relix-expr` that calls an FL op (RELIX.md sections 2.3 and 7.5): the check declares the `fl.*` functions
 * the clause calls, as the bake does, so that an exposed op is not reported as unknown. The exposure is the real
 * catalogue's; the runtime is never called (the check only analyses).
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import type { PackManifest, WorkerPackEntry } from "@forge/packs";
import type { ForgeRuntime } from "@forge/lang";
import { assembleRuntime, buildCatalogue } from "@forge/ops";
import type { ExtCheckRequest } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { loadEngine, resetEngineForTests } from "../src/engine.js";
import type { RelixWeb } from "../engine/relix-web.mjs";
import { setFlHost } from "../src/fl-bridge/batch.js";
import { checkRelixExpr } from "../src/ui/check.js";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url));
const manifest = JSON.parse(readFileSync(`${root}/manifest.json`, "utf8")) as PackManifest;

const SCHEMA = [
  { name: "payload", type: "str" },
  { name: "n", type: "int" },
] as const;

const req = (op: string, param: string, text: string): ExtCheckRequest => ({
  kind: "relix-expr",
  text,
  op,
  param,
  inputs: [{ name: "/steps/0", schema: SCHEMA }],
});

describe("the check of a clause that calls an FL op", () => {
  let engine: RelixWeb;
  let catalogue: ReturnType<typeof buildCatalogue>;
  beforeAll(async () => {
    engine = await loadEngine();
    const entry: WorkerPackEntry = {
      requires: [],
      vocabularies: ["relix"],
      kinds: ["relation", "relix-expr"],
      effects: [],
      conversions: manifest.conversions ?? [],
      load: () => import("../src/worker.js"),
    };
    const loader = createPackLoader({
      core: createNodeProvider(coreRoot),
      packs: { relix: entry },
    });
    const bundle = await loader.loadBundle("all", ["relix"]);
    catalogue = buildCatalogue(assembleRuntime(bundle), { warn: () => undefined });
  }, 120_000);
  afterAll(() => {
    setFlHost(null);
    resetEngineForTests();
  });

  describe("with the exposure report", () => {
    beforeAll(() => setFlHost({ runtime: {} as ForgeRuntime, catalogue }));

    test("an exposed op is ok in a proj and in a cond, nested calls included", () => {
      const call = "fl.base64.decode(payload, 'standard')";
      expect(checkRelixExpr(req("relix:project", "proj", `${call} AS d`), engine)).toEqual({
        status: "ok",
      });
      expect(checkRelixExpr(req("relix:select", "cond", `LENGTH(${call}) > 1`), engine)).toEqual({
        status: "ok",
      });
      expect(
        checkRelixExpr(
          req("relix:project", "proj", `fl.charset.decode(${call}, 'utf-8') AS t`),
          engine,
        ),
      ).toEqual({ status: "ok" });
    });

    test("a misspelled name is invalid, with its position", () => {
      expect(
        checkRelixExpr(
          req("relix:select", "cond", "n > 1 AND fl.base64.decod(payload, 'standard') = 'x'"),
          engine,
        ),
      ).toMatchObject({ status: "invalid", line: 1, column: 11 });
    });
  });

  describe("without the exposure report", () => {
    beforeAll(() => setFlHost(null));

    test("an fl call is not reported as unknown", () => {
      const a = checkRelixExpr(
        req("relix:project", "proj", "fl.base64.decode(payload, 'standard') AS d"),
        engine,
      );
      expect(a.status).not.toBe("invalid");
      const b = checkRelixExpr(
        req("relix:select", "cond", "fl.base64.decod(payload, 'standard') = 'x'"),
        engine,
      );
      expect(b.status).not.toBe("invalid");
    });

    test("an error that is not about an fl call is still reported", () => {
      expect(
        checkRelixExpr(req("relix:select", "cond", "zz > 1 AND fl.a.b(n) = 1"), engine),
      ).toMatchObject({ status: "invalid" });
    });
  });
});
