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
 * The pack's engine module (`src/engine.ts`): the hook of `WorkerPackHost.onBake`, the deadline, `needsHardKill` for the
 * words that run the engine and the version rule (PACKS.md section 5.5; RECIPES-1.2.md section 19.1 a). The engine is the real
 * one; the cancellation tests that need a second thread are in `cancel.test.ts`.
 */
import type { Limits } from "@forge/lang";
import { definePrimitive } from "@forge/lang";
import { PackInitError, assembleRuntime, buildCatalogue } from "@forge/ops";
import type { BakeContext, WorkerPack, WorkerPackHost } from "@forge/ops";
import { loadBundleNode } from "@forge/ops/node";
import { createBakerCore } from "@forge/worker";
import { afterEach, describe, expect, test } from "vitest";
import {
  ENGINE_PRIMITIVE_OPTIONS,
  ENGINE_RUNNING_OPTIONS,
  ENGINE_VERSION,
  beginBake,
  currentBake,
  engineIfLoaded,
  loadEngine,
  resetEngineForTests,
  runLimits,
  timeLeftMs,
} from "../src/engine.js";

afterEach(() => resetEngineForTests());

const LIMITS = { maxMillis: 1000 } as Limits;
const bakeContext = (over: Partial<BakeContext> = {}): BakeContext => ({
  signal: new AbortController().signal,
  abortFlag: null,
  limits: LIMITS,
  deadlineAt: null,
  ...over,
});

describe("lazy loading", () => {
  test("nothing is loaded until loadEngine is called, and then once", async () => {
    expect(engineIfLoaded()).toBeNull();
    const [a, b] = await Promise.all([loadEngine(), loadEngine()]);
    expect(a).toBe(b);
    expect(engineIfLoaded()).toBe(a);
    expect(a.version()).toBe("1.0.0-rc13");
    expect(await loadEngine()).toBe(a);
  });

  test("beginBake does not load the engine", () => {
    const end = beginBake(bakeContext());
    expect(engineIfLoaded()).toBeNull();
    end();
  });
});

describe("the bake hook (WorkerPackHost.onBake)", () => {
  test("keeps the bake in progress, and forgets it at the end", () => {
    const bake = bakeContext();
    const end = beginBake(bake);
    expect(currentBake()).toBe(bake);
    end();
    expect(currentBake()).toBeNull();
  });

  test("an end that comes after a newer bake began does not forget the newer bake", () => {
    const first = beginBake(bakeContext());
    const second = bakeContext();
    const endSecond = beginBake(second);
    first();
    expect(currentBake()).toBe(second);
    endSecond();
  });

  test("the flag set before an engine run stops it (E_ABORTED) while the bake lasts, and not after", async () => {
    const engine = await loadEngine();
    const session = (JSON.parse(engine.open()) as { session: number }).session;
    const long =
      'source R from generator { name: "Range", lo: "1", hi: "3000" };\nquery { γ COUNT(*) → c (R × π n → m (R)) };';
    const flag = new Int32Array(new SharedArrayBuffer(4));
    Atomics.store(flag, 0, 1);
    const end = beginBake(bakeContext({ abortFlag: flag }));
    const t = performance.now();
    const stopped = JSON.parse(engine.run(session, long, { limits: { timeoutMs: 0 } })) as {
      error: { kind: string; code: string };
    };
    expect(stopped.error).toMatchObject({ kind: "cancelled", code: "E_ABORTED" });
    // The query runs for about fifty seconds unstopped; under a loaded machine the stop is seconds at most.
    expect(performance.now() - t).toBeLessThan(10_000);
    end();
    // The flag is still set, but nothing polls it between bakes: the next call works.
    expect(JSON.parse(engine.run(session, "query { UNIT };", null))).toMatchObject({ ok: true });
  });

  test("a bake that has no flag leaves the engine unpolled", async () => {
    const engine = await loadEngine();
    const session = (JSON.parse(engine.open()) as { session: number }).session;
    const end = beginBake(bakeContext());
    expect(JSON.parse(engine.run(session, "query { UNIT };", null))).toMatchObject({ ok: true });
    end();
  });

  test("activate registers one hook, and the real baker core calls it around a bake", async () => {
    const pack = (await import("../src/worker.js")).default as WorkerPack;
    const seen: { bake: BakeContext; during: BakeContext | null }[] = [];
    const flag = new Int32Array(new SharedArrayBuffer(4));
    const baker = createBakerCore({
      packLoader: {
        async loadBundle(names, packs) {
          if (packs.some((p) => p !== "relix")) {
            throw new PackInitError("unknown-pack", "unknown pack");
          }
          return {
            ...(await loadBundleNode(names)),
            packs: [...packs],
            activate: async (host: WorkerPackHost) => {
              await pack.activate?.({
                ...host,
                onBake: (start) =>
                  host.onBake((bake) => {
                    const end = start(bake);
                    seen.push({ bake, during: currentBake() });
                    return end;
                  }),
              });
            },
          };
        },
      },
    });
    await baker.init({ packs: ["relix"] });
    const recipe = {
      forge: 1,
      steps: [{ kind: "op", op: "hex:encode", params: { case: "lower", delimiter: "none" } }],
    };
    const r = await baker.bake(recipe, new TextEncoder().encode("ab"), {
      trust: "trusted",
      abortFlag: flag,
    });
    expect(r).toMatchObject({ ok: true });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.during).toBe(seen[0]?.bake);
    expect(seen[0]?.bake.abortFlag).toBe(flag);
    expect(currentBake()).toBeNull();
    expect(engineIfLoaded()).toBeNull();
    await baker.dispose();
  });
});

describe("the deadline", () => {
  test("is what is left of the bake's time, at least 1 ms, and null with no bake or no deadline", () => {
    expect(timeLeftMs(1000)).toBeNull();
    expect(runLimits(1000)).toEqual({ timeoutMs: 0 });
    const end = beginBake(bakeContext({ deadlineAt: 5000 }));
    expect(timeLeftMs(1000)).toBe(4000);
    expect(timeLeftMs(4999.2)).toBe(1);
    expect(timeLeftMs(9000)).toBe(1);
    expect(runLimits(1250)).toEqual({ timeoutMs: 3750 });
    end();
    const open = beginBake(bakeContext({ deadlineAt: null }));
    expect(timeLeftMs(1000)).toBeNull();
    open();
  });
});

describe("needsHardKill and the version rule", () => {
  /** Three words over primitives that carry the pack's options: a source, an operator and a terminal that runs the engine. */
  function catalogueFor(version: string) {
    const options = { version: `relix-web ${version}` };
    const source = definePrimitive("relix", "_source", "( str -- str )", (s: unknown) => s, {
      doc: "Builds a leaf.",
      ...ENGINE_PRIMITIVE_OPTIONS,
      ...options,
    });
    const terminal = definePrimitive("relix", "_terminal", "( str -- str )", (s: unknown) => s, {
      doc: "Runs the engine.",
      ...ENGINE_RUNNING_OPTIONS,
      ...options,
    });
    const runtime = assembleRuntime({
      vocabs: ["relix"],
      units: [
        {
          vocab: "relix",
          name: "relix.fth",
          deps: [],
          source: `IN: relix
: from ( t:str -- str ) "Lift." doc "Relix: sources" category _source ;
: run ( r:str -- str ) "Run." doc "Relix: terminals" category _terminal ;
: wrapped ( r:str -- str ) "Wrap." doc "Relix: terminals" category run ;
`,
        },
      ],
      primitives: [source, terminal],
    });
    return buildCatalogue(runtime);
  }
  const op = (cat: ReturnType<typeof catalogueFor>, q: string) =>
    cat.ops.find((o) => o.qname === q);

  test("a word that runs the engine needs a hard kill, and so does a word over it; a source does not", () => {
    const cat = catalogueFor(ENGINE_VERSION);
    expect(op(cat, "relix:run")?.needsHardKill).toBe(true);
    expect(op(cat, "relix:wrapped")?.needsHardKill).toBe(true);
    expect(op(cat, "relix:from")?.needsHardKill).toBe(false);
  });

  test("every primitive carries the engine version: the op hashes move when the version does", () => {
    const a = catalogueFor(ENGINE_VERSION);
    const b = catalogueFor("1.0.0-rc13+web.3");
    for (const q of ["relix:from", "relix:run", "relix:wrapped"]) {
      expect(op(a, q)?.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(op(b, q)?.hash).not.toBe(op(a, q)?.hash);
    }
    expect(catalogueFor(ENGINE_VERSION).version).toBe(a.version);
    expect(b.version).not.toBe(a.version);
  });

  test("the constants hold the rule: the version contains the manifest's, and only the engine runner needs a hard kill", () => {
    expect(ENGINE_PRIMITIVE_OPTIONS.version).toContain(ENGINE_VERSION);
    expect(ENGINE_RUNNING_OPTIONS.version).toContain(ENGINE_VERSION);
    expect("hardKill" in ENGINE_PRIMITIVE_OPTIONS).toBe(false);
    expect(ENGINE_RUNNING_OPTIONS.hardKill).toBe(true);
  });
});
