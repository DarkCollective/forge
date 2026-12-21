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
import { describe, expect, test } from "vitest";
import { definePrimitive } from "./primitives.js";
import { createRuntime } from "./runtime.js";
import type { PrimitiveContext, PrimitiveDef, RunOptions } from "./types.js";

const prims = (): PrimitiveDef[] => [
  definePrimitive("cx", "charge", "( n:int -- )", (n: unknown, ctx: unknown) => {
    (ctx as PrimitiveContext).charge(Number(n));
  }),
  definePrimitive("cx", "bad", "( -- )", (ctx: unknown) => {
    (ctx as PrimitiveContext).charge(1.5);
  }),
  definePrimitive("cx", "neg", "( -- )", (ctx: unknown) => {
    (ctx as PrimitiveContext).charge(-1);
  }),
  definePrimitive("cx", "loop", "( n:int -- )", (n: unknown, ctx: unknown) => {
    const c = ctx as PrimitiveContext;
    for (let i = 0; i < Number(n); i++) c.charge(1);
  }),
  definePrimitive("cx", "spin", "( -- )", (ctx: unknown) => {
    for (;;) (ctx as PrimitiveContext).charge(0);
  }),
  definePrimitive("cx", "burn", "( -- )", (ctx: unknown) => {
    for (;;) (ctx as PrimitiveContext).charge(1);
  }),
  definePrimitive("cx", "sized", "( b:bytes -- int )", (b: unknown) => (b as Uint8Array).length, {
    cost: (args) => Math.ceil((args[0] as Uint8Array).length / 4),
  }),
  definePrimitive("cx", "badcost", "( -- )", () => undefined, { cost: () => -1 }),
];

const rt = () => createRuntime({ primitives: prims() });
const go = (src: string, opts: RunOptions = {}) => rt().run(src, opts);

describe("PrimitiveContext.charge", () => {
  test("adds to the step counter", async () => {
    const a = await go("0 cx:charge");
    const b = await go("100 cx:charge");
    expect(a.ok && b.ok).toBe(true);
    expect(b.steps - a.steps).toBe(100);
  });

  test("a primitive that never charges costs one step", async () => {
    const a = await go("1 drop");
    const b = await go("1 drop 2 drop");
    expect(b.steps - a.steps).toBe(2);
  });

  test("a bad n is a programmer error: RangeError, reported as E_PRIMITIVE", async () => {
    for (const w of ["cx:bad", "cx:neg"]) {
      const r = await go(w);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe("E_PRIMITIVE");
        expect(r.error.message).toMatch(/non-negative safe integer/);
      }
    }
  });

  test("exceeding maxSteps raises E_LIMIT_STEPS, and try does not catch it", async () => {
    const limits = { maxSteps: 100 };
    for (const src of ["200 cx:charge", "[ 200 cx:charge ] [ drop ] try", "1000 cx:loop"]) {
      const r = await go(src, { limits });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe("E_LIMIT_STEPS");
    }
    expect((await go("10 cx:charge", { limits })).ok).toBe(true);
  });

  test("the step at which the limit is reached is deterministic", async () => {
    const seen = new Set<number>();
    for (let i = 0; i < 3; i++) {
      const r = await go("cx:burn", { limits: { maxSteps: 5000 } });
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe("E_LIMIT_STEPS");
        seen.add(r.steps);
      }
    }
    expect([...seen]).toEqual([5001]);
  });

  test("charge(0) in a loop is stopped by the deadline", async () => {
    const r = await go("cx:spin", { limits: { maxMillis: 50 } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("E_LIMIT_TIME");
  });

  test("charge(0) in a loop is stopped by an abort flag, with no watchdog", async () => {
    const flag = new Int32Array(new SharedArrayBuffer(4));
    Atomics.store(flag, 0, 1);
    const r = await go("cx:spin", { abortFlag: flag });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("E_ABORTED");
  });

  test("an abort signal stops a primitive that charges one at a time", async () => {
    let aborted = false;
    const signal = {
      get aborted() {
        return aborted;
      },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    let calls = 0;
    const p = definePrimitive("cx", "tick", "( -- )", (ctx: unknown) => {
      const c = ctx as PrimitiveContext;
      for (;;) {
        c.charge(1);
        if (++calls === 3000) aborted = true;
      }
    });
    const r = await createRuntime({ primitives: [p] }).run("cx:tick", { signal });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("E_ABORTED");
    // Polled when the total crossed 2048 and again at 3072: the abort at 3000 is seen at 3072.
    expect(r.steps).toBe(3072);
    expect(calls).toBeLessThan(3072);
  });

  test("the trace reports the counter after a charge", async () => {
    const r = await go("500 cx:charge 1 drop", { trace: true });
    expect(r.ok).toBe(true);
    const steps = (r.trace ?? []).map((t) => t.step);
    expect(steps[steps.length - 1]).toBe(r.steps);
    expect(r.steps).toBeGreaterThan(500);
  });
});

describe("PrimitiveDef.cost", () => {
  test("is charged before fn, from the arguments", async () => {
    const b = await go('"abcdefgh" str>bytes cx:sized drop');
    const c = await go('"abcdefgh" str>bytes len drop');
    if (!b.ok || !c.ok) throw new Error("run failed");
    // the same instructions; the extra charge is ceil(8 / 4) = 2
    expect(b.steps - c.steps).toBe(2);
  });

  test("a negative cost is a programmer error", async () => {
    const r = await go("cx:badcost");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("E_PRIMITIVE");
  });

  test("a cost over the limit stops the primitive before fn runs", async () => {
    let ran = false;
    const p = definePrimitive(
      "cx",
      "heavy",
      "( -- )",
      () => {
        ran = true;
      },
      { cost: () => 1000 },
    );
    const r = await createRuntime({ primitives: [p] }).run("cx:heavy", {
      limits: { maxSteps: 100 },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("E_LIMIT_STEPS");
    expect(ran).toBe(false);
  });
});
