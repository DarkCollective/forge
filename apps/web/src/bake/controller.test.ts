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
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadBundleNode } from "@forge/ops/node";
import type { Catalogue } from "@forge/ops";
import type { Recipe } from "@forge/recipe";
import { createInProcessBaker } from "@forge/worker";
import type { Baker, BakerInit } from "@forge/worker";
import { describe, expect, it } from "vitest";
import { createActions, createAppStore } from "../state/actions.js";
import { DEFAULT_LAYOUT } from "../state/layout.js";
import {
  createBakeController,
  debugOptionsFor,
  hasBreakpoints,
  namedInputsOf,
  type BakeControllerDeps,
} from "./controller.js";
import { fakeTimers } from "./fake-timers.js";
import { createBakeUiStore } from "./ui-state.js";
import { createMemoryDatabase } from "../persist/db.js";
import { createVariableStore } from "../variables/store.js";

const catalogue = JSON.parse(
  readFileSync(fileURLToPath(import.meta.resolve("@forge/ops/catalogue.json")), "utf8"),
) as Catalogue;

const HEX: Recipe = {
  forge: 1,
  steps: [{ kind: "op", op: "hex:encode", params: { case: "lower", delimiter: "none" } }],
};

interface SetupOptions {
  readonly autoBake?: boolean;
  /** Awaited before each init of a baker, as a slow network or device would have it. */
  readonly beforeInit?: () => Promise<void>;
  readonly packs?: BakeControllerDeps["packs"];
}

function setup(options: SetupOptions = {}) {
  const store = createAppStore({ layout: { ...DEFAULT_LAYOUT }, theme: "system" });
  const actions = createActions(store, false);
  const timers = fakeTimers();
  const ui = createBakeUiStore();
  const inits: BakerInit[] = [];
  const createBaker = (): Baker => {
    const inner = createInProcessBaker({ loadBundle: loadBundleNode });
    return {
      get hardKill() {
        return inner.hardKill;
      },
      init: async (init) => {
        inits.push(init ?? {});
        await options.beforeInit?.();
        // The packs of these tests exist only as names.
        const rest: { packs?: readonly string[] } & Omit<BakerInit, "packs"> = { ...init };
        delete rest.packs;
        return inner.init(rest);
      },
      bake: (r, i, o) => inner.bake(r, i, o),
      step: () => inner.step(),
      continue: () => inner.continue(),
      cancel: () => inner.cancel(),
      dispose: () => inner.dispose(),
    };
  };
  const db = createMemoryDatabase();
  const variables = createVariableStore(() => Promise.resolve(db));
  const warnings: string[] = [];
  const controller = createBakeController({
    store,
    actions,
    createBaker,
    ui,
    timers,
    variables,
    warn: (m) => warnings.push(m),
    ...(options.packs === undefined ? {} : { packs: options.packs }),
  });
  actions.setSetting("autoBake", options.autoBake ?? true);
  actions.setCatalogue(catalogue);
  return { store, actions, timers, ui, controller, inits, warnings, variables };
}

function textOf(result: unknown): string | null {
  const r = result as { ok: boolean; output?: { text?: string | null } } | null;
  return r !== null && r.ok ? (r.output?.text ?? null) : null;
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 400; i += 1) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error("timed out");
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

describe("auto-bake", () => {
  it("queues, waits for the debounce, then runs the active input", async () => {
    const { store, actions, timers, controller } = setup();
    actions.loadDocument({ recipe: HEX });
    await controller.start();
    await controller.idle();
    // the start-up bake of the empty input
    actions.setInputBytes(store.get().activeInputId, enc("Hi"));
    expect(store.get().bake.status).toBe("queued");
    timers.advance(299);
    expect(store.get().bake.status).toBe("queued");
    timers.advance(1);
    await controller.idle();
    expect(store.get().bake.status).toBe("done");
    expect(textOf(store.get().bake.result)).toBe("4869");
    expect(store.get().bake.stale).toBe(false);
    expect(store.get().bake.elapsedMs).not.toBeNull();
    await controller.dispose();
  });

  it("does not run on change when auto-run is off; the Run button does", async () => {
    const { store, actions, timers, controller } = setup({ autoBake: false });
    actions.loadDocument({ recipe: HEX });
    await controller.start();
    actions.setInputBytes(store.get().activeInputId, enc("Hi"));
    timers.advance(5000);
    await controller.idle();
    expect(store.get().bake.status).toBe("idle");
    controller.bakeNow();
    await controller.idle();
    expect(textOf(store.get().bake.result)).toBe("4869");
    await controller.dispose();
  });

  it("skips running while the pipeline has errors and shows the issues", async () => {
    const { store, actions, controller } = setup({ autoBake: false });
    actions.loadDocument({ recipe: { forge: 1, steps: [{ kind: "op", op: "nope:nope" }] } });
    await controller.start();
    controller.bakeNow();
    await controller.idle();
    const bake = store.get().bake;
    expect(bake.status).toBe("failed");
    expect(bake.result?.ok).toBe(false);
    if (bake.result !== null && !bake.result.ok) {
      expect(bake.result.error.code).toBe("E_RECIPE_INVALID");
      expect(bake.result.error.issues?.some((i) => i.code === "unknown-op")).toBe(true);
    }
    await controller.dispose();
  });

  it("a newer edit supersedes a run in flight", async () => {
    const { store, actions, timers, controller } = setup();
    actions.loadDocument({ recipe: HEX });
    await controller.start();
    actions.setInputBytes(store.get().activeInputId, enc("a"));
    timers.advance(300);
    actions.setInputBytes(store.get().activeInputId, enc("b"));
    timers.advance(300);
    await controller.idle();
    expect(textOf(store.get().bake.result)).toBe("62");
    await controller.dispose();
  });
});

describe("debugging", () => {
  const TWO: Recipe = {
    forge: 1,
    steps: [
      {
        kind: "op",
        op: "hex:encode",
        params: { case: "lower", delimiter: "none" },
        breakpoint: true,
      },
      { kind: "op", op: "hex:decode" },
    ],
  };

  it("pauses at a breakpoint, shows the data, continues to the end", async () => {
    const { store, actions, controller } = setup({ autoBake: false });
    actions.loadDocument({ recipe: TWO });
    actions.setInputBytes(store.get().activeInputId, enc("Hi"));
    await controller.start();
    controller.bakeNow();
    await until(() => store.get().bake.status === "paused");
    const paused = store.get().bake.paused;
    expect(paused?.path).toBe("/steps/0");
    expect(paused?.reason).toBe("breakpoint");
    expect(paused?.data).toMatchObject({ kind: "bytes", text: "Hi" });
    expect(store.get().ui.selectedPath).toBe("/steps/0");
    controller.continue();
    await controller.idle();
    expect(store.get().bake.status).toBe("done");
    expect(textOf(store.get().bake.result)).toBe("Hi");
    expect(store.get().bake.paused).toBeNull();
    await controller.dispose();
  });

  it("keeps the registers of a pause in the ui store and clears them on resume (WP 6.40, CR137)", async () => {
    const { store, actions, ui, controller } = setup({ autoBake: false });
    const REG: Recipe = {
      forge: 1,
      steps: [
        {
          kind: "register",
          name: "hexed",
          steps: [{ kind: "op", op: "hex:encode", params: { case: "lower", delimiter: "none" } }],
        },
        {
          kind: "op",
          op: "hex:encode",
          params: { case: "lower", delimiter: "none" },
          breakpoint: true,
        },
      ],
    } as never;
    actions.loadDocument({ recipe: REG });
    actions.setInputBytes(store.get().activeInputId, enc("Hi"));
    ui.set({ debug: true });
    await controller.start();
    controller.bakeNow();
    await until(() => store.get().bake.status === "paused");
    const regs = ui.get().pausedRegisters;
    expect(regs.map((r) => r.name)).toEqual(["hexed"]);
    expect(regs[0]?.path).toBe("/steps/0");
    expect(regs[0]?.value).toMatchObject({ kind: "str", text: "4869" });
    controller.continue();
    await controller.idle();
    expect(ui.get().pausedRegisters).toEqual([]);
    await controller.dispose();
  });

  it("starts paused in debug mode and steps through", async () => {
    const { store, actions, ui, controller } = setup({ autoBake: false });
    actions.loadDocument({ recipe: HEX });
    actions.setInputBytes(store.get().activeInputId, enc("Hi"));
    ui.set({ debug: true, startPaused: true });
    await controller.start();
    controller.bakeNow();
    await until(() => store.get().bake.status === "paused");
    expect(store.get().bake.paused?.reason).toBe("start");
    controller.step();
    await controller.idle();
    expect(store.get().bake.status).toBe("done");
    await controller.dispose();
  });

  it("cancels a paused run", async () => {
    const { store, actions, controller } = setup({ autoBake: false });
    actions.loadDocument({ recipe: TWO });
    await controller.start();
    controller.bakeNow();
    await until(() => store.get().bake.status === "paused");
    controller.cancel();
    await controller.idle();
    expect(store.get().bake.status).toBe("cancelled");
    expect(store.get().bake.paused).toBeNull();
    await controller.dispose();
  });

  it("decides the debug option", () => {
    expect(hasBreakpoints(TWO.steps)).toBe(true);
    expect(hasBreakpoints(HEX.steps)).toBe(false);
    expect(
      hasBreakpoints([
        { kind: "op", op: "x:y", breakpoint: true, disabled: true },
        { kind: "repeat", times: 2, steps: [{ kind: "op", op: "x:y", breakpoint: true }] },
      ]),
    ).toBe(true);
    expect(debugOptionsFor(HEX, { debug: false, startPaused: false })).toBeUndefined();
    expect(debugOptionsFor(TWO, { debug: false, startPaused: false })).toEqual({});
    expect(debugOptionsFor(HEX, { debug: true, startPaused: true })).toEqual({ startPaused: true });
  });
});

describe("a run that waits for the baker to load", () => {
  /** A gate that holds every init until it is opened. */
  function gate() {
    let open = (): void => undefined;
    const opened = new Promise<void>((resolve) => (open = resolve));
    return { open, beforeInit: () => opened };
  }

  it("is not cancelled by a reload that was asked for before it", async () => {
    const { open, beforeInit } = gate();
    const { store, actions, timers, controller } = setup({ beforeInit });
    actions.loadDocument({ recipe: HEX });
    actions.setInputBytes(store.get().activeInputId, enc("Hi"));
    const started = controller.start();
    // The change queues a reload behind the first one; its run comes before either is over.
    actions.setUserSource("IN: user\n");
    timers.advance(10_000);
    expect(store.get().bake.status).toBe("baking");
    open();
    await started;
    await controller.idle();
    timers.advance(10_000);
    await controller.idle();
    expect(store.get().bake.status).toBe("done");
    expect(textOf(store.get().bake.result)).toBe("4869");
    await controller.dispose();
  });

  it("runs on the new baker when a pack goes off meanwhile", async () => {
    const { open, beforeInit } = gate();
    let enabled = ["some-pack"];
    const { store, actions, timers, controller } = setup({
      beforeInit,
      packs: () => ({ vocabs: new Map(), enabled }),
    });
    actions.loadDocument({ recipe: HEX });
    actions.setInputBytes(store.get().activeInputId, enc("Hi"));
    const started = controller.start();
    enabled = [];
    actions.setInputBytes(store.get().activeInputId, enc("Ho"));
    timers.advance(10_000);
    expect(store.get().bake.status).toBe("baking");
    open();
    await started;
    await controller.idle();
    timers.advance(10_000);
    await controller.idle();
    expect(store.get().bake.status).toBe("done");
    expect(textOf(store.get().bake.result)).toBe("486f");
    await controller.dispose();
  });

  it("with auto-run off, a run in progress ends when a reload is asked for", async () => {
    const { store, actions, controller } = setup({ autoBake: false });
    actions.loadDocument({ recipe: HEX });
    await controller.start();
    controller.bakeNow();
    actions.setUserSource("IN: user\n");
    expect(store.get().bake.status).toBe("cancelled");
    await controller.idle();
    expect(store.get().bake.status).toBe("cancelled");
    await controller.dispose();
  });
});

describe("user words", () => {
  it("initialises the baker with the user unit and re-initialises when it changes", async () => {
    const { store, actions, controller, inits } = setup({ autoBake: false });
    await controller.start();
    expect(inits[0]).toEqual({ vocabs: [], units: [] });
    const source = "IN: user\n";
    actions.setUserSource(source);
    await controller.idle();
    expect(inits.at(-1)).toEqual({ vocabs: [], units: [{ name: "user", source }] });
    expect(store.get().user.error).toBeNull();
    await controller.dispose();
  });

  it("reports a unit that fails to load and keeps running without it", async () => {
    const { store, actions, controller, inits } = setup({ autoBake: false });
    actions.loadDocument({ recipe: HEX });
    actions.setInputBytes(store.get().activeInputId, enc("Hi"));
    await controller.start();
    actions.setUserSource("IN: user\n: broken ( -- \n");
    await controller.idle();
    expect(store.get().user.error).not.toBeNull();
    expect(inits.at(-1)).toEqual({ vocabs: ["hex"] });
    controller.bakeNow();
    await controller.idle();
    expect(textOf(store.get().bake.result)).toBe("4869");
    await controller.dispose();
  });
});

describe("closure loading (PACKS.md section 4.4)", () => {
  const UPPER: Recipe = { forge: 1, steps: [{ kind: "op", op: "text:upper" }] };
  const MAGIC: Recipe = { forge: 1, steps: [{ kind: "op", op: "magic:identify" }] };

  it("starts with the vocabularies of the pipeline, not all of them", async () => {
    const { actions, controller, inits } = setup({ autoBake: false });
    actions.loadDocument({ recipe: HEX });
    await controller.start();
    expect(inits).toEqual([{ vocabs: ["hex"], units: [] }]);
    await controller.dispose();
  });

  it("grows the set when a pipeline needs a new vocabulary, and only grows", async () => {
    const { store, actions, controller, inits } = setup({ autoBake: false });
    actions.loadDocument({ recipe: HEX });
    actions.setInputBytes(store.get().activeInputId, enc("Hi"));
    await controller.start();
    controller.bakeNow();
    await controller.idle();
    expect(inits).toHaveLength(1); // covered: no re-init
    actions.loadDocument({ recipe: UPPER });
    controller.bakeNow();
    await controller.idle();
    expect(inits).toHaveLength(2);
    expect(inits[1]?.vocabs).toEqual(["base64", "hex", "json", "recipe", "regex", "text"]); // loaded, plus new
    expect(textOf(store.get().bake.result)).toBe("HI");
    // going back to the first recipe needs nothing, and the set stays
    actions.loadDocument({ recipe: HEX });
    controller.bakeNow();
    await controller.idle();
    expect(inits).toHaveLength(2);
    expect(textOf(store.get().bake.result)).toBe("4869");
    await controller.dispose();
  });

  it("a user unit that names a vocabulary adds it, and a change of the unit resets the set", async () => {
    const { store, actions, controller, inits } = setup({ autoBake: false });
    actions.loadDocument({ recipe: HEX });
    await controller.start();
    actions.loadDocument({ recipe: UPPER });
    controller.bakeNow();
    await controller.idle();
    expect(inits.at(-1)?.vocabs).toEqual(["base64", "hex", "json", "recipe", "regex", "text"]);
    const source = "IN: user\n: f ( x:str -- str ) x 13 classical:rot ;\n";
    actions.setUserSource(source);
    await controller.idle();
    expect(inits.at(-1)).toEqual({
      vocabs: ["classical", "text"],
      units: [{ name: "user", source }],
    });
    expect(store.get().user.error).toBeNull();
    await controller.dispose();
  });

  it("a catalogue-wide vocabulary loads all of core", async () => {
    const { actions, controller, inits } = setup({ autoBake: false });
    actions.loadDocument({ recipe: MAGIC });
    await controller.start();
    expect(inits).toEqual([{ vocabs: "all", units: [] }]);
    controller.bakeNow();
    await controller.idle();
    actions.loadDocument({ recipe: UPPER });
    controller.bakeNow();
    await controller.idle();
    expect(inits).toHaveLength(1); // everything is loaded already
    await controller.dispose();
  });
});

describe("extCheck", () => {
  const request = { kind: "k", text: "t", op: "o:p", param: "x" };
  function withBaker(extra: Partial<Baker>) {
    const store = createAppStore({ layout: { ...DEFAULT_LAYOUT }, theme: "system" });
    const actions = createActions(store, false);
    const controller = createBakeController({
      store,
      actions,
      createBaker: () => ({ ...createInProcessBaker({ loadBundle: loadBundleNode }), ...extra }),
      ui: createBakeUiStore(),
      timers: fakeTimers(),
    });
    actions.setCatalogue(catalogue);
    return { store, controller };
  }

  it("is unavailable before the baker exists", async () => {
    const { controller } = withBaker({});
    expect(await controller.extCheck(request)).toEqual({
      status: "unavailable",
      reason: "not-ready",
    });
  });

  it("is unavailable when the baker has no checks, and when it throws", async () => {
    const none = withBaker({ extCheck: undefined });
    await none.controller.start();
    expect(await none.controller.extCheck(request)).toEqual({
      status: "unavailable",
      reason: "no-checker",
    });
    await none.controller.dispose();
    const bad = withBaker({ extCheck: () => Promise.reject(new Error("x")) });
    await bad.controller.start();
    expect(await bad.controller.extCheck(request)).toEqual({
      status: "unavailable",
      reason: "error",
    });
    await bad.controller.dispose();
  });

  it("hands the request and the signal to the baker, and is busy while a run runs or is paused", async () => {
    const seen: unknown[] = [];
    const { store, controller } = withBaker({
      extCheck: ((r: unknown, signal?: AbortSignal) => {
        seen.push(r, signal);
        return Promise.resolve({ status: "ok" });
      }) as Baker["extCheck"],
    });
    await controller.start();
    await controller.idle();
    const signal = new AbortController().signal;
    expect(await controller.extCheck(request, signal)).toEqual({ status: "ok" });
    expect(seen).toEqual([request, signal]);
    for (const status of ["baking", "paused"] as const) {
      store.set({ bake: { ...store.get().bake, status } });
      expect(await controller.extCheck(request)).toEqual({
        status: "unavailable",
        reason: "busy",
      });
    }
    expect(seen).toHaveLength(2);
    await controller.dispose();
  });
});

describe("extView", () => {
  const request = { kind: "k", payload: "{}" };
  function withBaker(extra: Partial<Baker>) {
    const store = createAppStore({ layout: { ...DEFAULT_LAYOUT }, theme: "system" });
    const actions = createActions(store, false);
    const inits: unknown[] = [];
    const controller = createBakeController({
      store,
      actions,
      createBaker: () => {
        const base = createInProcessBaker({ loadBundle: loadBundleNode });
        return {
          ...base,
          init: (r: Parameters<Baker["init"]>[0]) => {
            inits.push(r?.vocabs);
            return base.init(r);
          },
          ...extra,
        };
      },
      ui: createBakeUiStore(),
      timers: fakeTimers(),
    });
    actions.setCatalogue(catalogue);
    return { store, actions, controller, inits };
  }

  it("is unavailable before the baker exists, without a viewer, and while a run runs", async () => {
    const early = withBaker({});
    expect(await early.controller.extView(request)).toEqual({
      status: "unavailable",
      reason: "not-ready",
    });
    const none = withBaker({ extView: undefined });
    await none.controller.start();
    expect(await none.controller.extView(request)).toEqual({
      status: "unavailable",
      reason: "no-viewer",
    });
    await none.controller.dispose();
    const { store, controller } = withBaker({
      extView: () => Promise.resolve({ status: "ok", text: "t", notes: [] }),
    });
    await controller.start();
    store.set({ bake: { ...store.get().bake, status: "baking" } });
    expect(await controller.extView(request)).toEqual({ status: "unavailable", reason: "busy" });
    await controller.dispose();
  });

  it("loads what the pipeline needs before it asks, as a run would, and passes the signal on", async () => {
    const seen: unknown[] = [];
    const { actions, controller, inits } = withBaker({
      extView: ((r: unknown, signal?: AbortSignal) => {
        seen.push(r, signal);
        return Promise.resolve({ status: "ok", text: "t", notes: [] });
      }) as Baker["extView"],
    });
    await controller.start();
    const before = inits.length;
    actions.loadDocument({
      recipe: { forge: 1, steps: [{ kind: "op", op: "text:upper" }] } as Recipe,
    });
    const signal = new AbortController().signal;
    expect(await controller.extView(request, signal)).toEqual({
      status: "ok",
      text: "t",
      notes: [],
    });
    expect(seen).toEqual([request, signal]);
    expect(inits.length).toBeGreaterThan(before);
    await controller.dispose();
  });
});

describe("extCount", () => {
  const request = { kind: "relation", path: "/steps/1" };
  function withBaker(extra: Partial<Baker>) {
    const store = createAppStore({ layout: { ...DEFAULT_LAYOUT }, theme: "system" });
    const actions = createActions(store, false);
    const controller = createBakeController({
      store,
      actions,
      createBaker: () => ({ ...createInProcessBaker({ loadBundle: loadBundleNode }), ...extra }),
      ui: createBakeUiStore(),
      timers: fakeTimers(),
    });
    actions.setCatalogue(catalogue);
    return { store, controller };
  }

  it("is unavailable before the baker exists, and when the baker has no counter or throws", async () => {
    const { controller } = withBaker({});
    expect(await controller.extCount(request)).toEqual({
      status: "unavailable",
      reason: "not-ready",
    });
    const none = withBaker({ extCount: undefined });
    await none.controller.start();
    expect(await none.controller.extCount(request)).toEqual({
      status: "unavailable",
      reason: "no-counter",
    });
    await none.controller.dispose();
    const bad = withBaker({ extCount: () => Promise.reject(new Error("x")) });
    await bad.controller.start();
    expect(await bad.controller.extCount(request)).toEqual({
      status: "unavailable",
      reason: "error",
    });
    await bad.controller.dispose();
  });

  it("hands the request and the signal to the baker, and is busy while a run runs or is paused", async () => {
    const seen: unknown[] = [];
    const { store, controller } = withBaker({
      extCount: ((r: unknown, control?: { signal?: AbortSignal }) => {
        seen.push(r, control?.signal);
        return Promise.resolve({ status: "ok", rows: 4 });
      }) as Baker["extCount"],
    });
    await controller.start();
    await controller.idle();
    const signal = new AbortController().signal;
    expect(await controller.extCount(request, signal)).toEqual({ status: "ok", rows: 4 });
    expect(seen).toEqual([request, signal]);
    for (const status of ["baking", "paused"] as const) {
      store.set({ bake: { ...store.get().bake, status } });
      expect(await controller.extCount(request)).toEqual({
        status: "unavailable",
        reason: "busy",
      });
    }
    expect(seen).toHaveLength(2);
    await controller.dispose();
  });

  it("does not count on a run: only a request reaches the baker", async () => {
    let asked = 0;
    const { controller } = withBaker({
      extCount: (() => {
        asked++;
        return Promise.resolve({ status: "ok", rows: 0 });
      }) as Baker["extCount"],
    });
    await controller.start();
    controller.bakeNow();
    await controller.idle();
    expect(asked).toBe(0);
    await controller.dispose();
  });
});

describe("named input tabs reach the run", () => {
  const READ: Recipe = {
    forge: 1,
    steps: [{ kind: "op", op: "input:tab", params: { tab: "Key" } }],
  };

  it("passes the tabs the pipeline reads, by name, and rebakes when one changes", async () => {
    const { store, actions, timers, controller } = setup();
    actions.addInput("Key", enc("abc"));
    actions.addInput("Unread", enc("zzz"));
    actions.selectInput(store.get().inputs[0]!.id);
    actions.loadDocument({ recipe: READ });
    await controller.start();
    timers.advance(300);
    await controller.idle();
    expect(store.get().bake.status).toBe("done");
    expect(textOf(store.get().bake.result)).toBe("abc");
    const key = store.get().inputs.find((t) => t.name === "Key")!;
    actions.setInputBytes(key.id, enc("xyz"));
    expect(store.get().bake.status).toBe("queued");
    timers.advance(300);
    await controller.idle();
    expect(textOf(store.get().bake.result)).toBe("xyz");
    await controller.dispose();
  });

  it("names each tab once, skips names no tab has, and ignores a disabled step", () => {
    const { store, actions } = setup();
    actions.addInput("Key", enc("abc"));
    actions.loadDocument({
      recipe: {
        forge: 1,
        steps: [
          { kind: "op", op: "input:tab", params: { tab: "Key" } },
          { kind: "op", op: "input:tab", params: { tab: "Key" } },
          { kind: "op", op: "input:tab", params: { tab: "Gone" } },
          { kind: "op", op: "input:tab", params: { tab: "Input 1" }, disabled: true },
        ],
      },
    });
    expect(namedInputsOf(store.get()).map((n) => n.name)).toEqual(["Key"]);
  });

  it("a pipeline with a relix:parse step sends every tab, also from inside a lane", () => {
    const { store, actions } = setup();
    actions.addInput("Key", enc("abc"));
    actions.addInput("Other", enc("zzz"));
    actions.loadDocument({
      recipe: {
        forge: 1,
        steps: [
          { kind: "op", op: "input:tab", params: { tab: "Key" } },
          {
            kind: "op",
            op: "relix:join",
            pipe: "left",
            right: { steps: [{ kind: "op", op: "relix:parse" }] },
          },
        ],
      } as never,
    });
    expect(
      namedInputsOf(store.get())
        .map((n) => n.name)
        .sort(),
    ).toEqual(["Input 1", "Key", "Other"]);
  });

  it("without a relix:parse step only the tabs the steps name are sent", () => {
    const { store, actions } = setup();
    actions.addInput("Key", enc("abc"));
    actions.addInput("Other", enc("zzz"));
    actions.loadDocument({
      recipe: { forge: 1, steps: [{ kind: "op", op: "input:tab", params: { tab: "Key" } }] },
    });
    expect(namedInputsOf(store.get()).map((n) => n.name)).toEqual(["Key"]);
  });

  it("a missing tab is reported by the baker, not swallowed", async () => {
    const { actions, store, timers, controller } = setup();
    actions.loadDocument({
      recipe: { forge: 1, steps: [{ kind: "op", op: "input:tab", params: { tab: "Nope" } }] },
    });
    await controller.start();
    timers.advance(300);
    await controller.idle();
    const r = store.get().bake.result as { ok: boolean; error?: { message: string } } | null;
    expect(r?.ok).toBe(false);
    expect(r?.error?.message).toMatch(/no input tab named/);
    await controller.dispose();
  });
});

describe("the variables of the browser", () => {
  const recall = (name: string) => ({ kind: "op", op: "var:recall", params: { name } });
  const keep = (name: string, ...steps: unknown[]) => ({
    kind: "register",
    name,
    keep: true,
    steps,
  });
  const rec = (...steps: unknown[]): Recipe => ({ forge: 1, steps }) as Recipe;
  const str = (name: string, text: string) => ({
    name,
    data: JSON.stringify(["str", text]),
    type: "str",
    text: JSON.stringify(text),
  });
  const upper = { kind: "op", op: "text:upper" };

  it("change on Run only: an auto-run says what it would store", async () => {
    const { store, actions, timers, ui, controller, variables } = setup();
    actions.loadDocument({ recipe: rec(keep("A", upper)) });
    await controller.start();
    actions.setInputBytes(store.get().activeInputId, enc("hi"));
    timers.advance(300);
    await controller.idle();
    expect(store.get().bake.status).toBe("done");
    expect(variables.list()).toEqual([]);
    expect(ui.get().stored).toEqual({ kept: false, names: ["A"], removed: [], problem: "" });
    controller.bakeNow();
    await controller.idle();
    expect(variables.list()).toMatchObject([{ name: "A", text: '"HI"' }]);
    expect(ui.get().stored).toMatchObject({ kept: true, names: ["A"] });
    await controller.dispose();
  });

  it("that the pipeline reads run it again when they change, but not when its own run changed them", async () => {
    const { store, actions, timers, controller, variables } = setup();
    await variables.apply({ set: [str("A", "one")], removed: [] }, "page", "storing A");
    actions.loadDocument({ recipe: rec(recall("A"), upper, keep("A")) });
    await controller.start();
    timers.advance(300);
    await controller.idle();
    expect(textOf(store.get().bake.result)).toBe("ONE");
    controller.bakeNow();
    await controller.idle();
    expect(variables.get("A")?.text).toBe('"ONE"');
    timers.advance(5000);
    await controller.idle();
    expect(store.get().bake.status).toBe("done");

    await variables.apply({ set: [str("Z", "x")], removed: [] }, "worker", "storing Z");
    expect(store.get().bake.status).toBe("done");
    await variables.apply({ set: [str("A", "two")], removed: [] }, "worker", "storing A");
    expect(store.get().bake.status).toBe("queued");
    timers.advance(300);
    await controller.idle();
    expect(textOf(store.get().bake.result)).toBe("TWO");
    await variables.apply({ set: [], removed: ["A"] }, "page", "deleting A");
    timers.advance(300);
    await controller.idle();
    const result = store.get().bake.result;
    expect(result?.ok === false && result.error.message).toContain("no variable named 'A'");
    await controller.dispose();
  });

  it("mark the result as out of date when auto-run is off", async () => {
    const { store, actions, controller, variables } = setup({ autoBake: false });
    await variables.apply({ set: [str("A", "one")], removed: [] }, "page", "storing A");
    actions.loadDocument({ recipe: rec(recall("A")) });
    await controller.start();
    controller.bakeNow();
    await controller.idle();
    expect(store.get().bake.stale).toBe(false);
    await variables.apply({ set: [str("A", "two")], removed: [] }, "tab", "storing A");
    expect(store.get().bake).toMatchObject({ status: "done", stale: true });
    await controller.dispose();
  });

  it("are not touched by a run that fails", async () => {
    const { actions, controller, variables, ui } = setup({ autoBake: false });
    actions.loadDocument({ recipe: rec(keep("A"), recall("B")) });
    await controller.start();
    controller.bakeNow();
    await controller.idle();
    expect(variables.list()).toEqual([]);
    expect(ui.get().stored).toBeNull();
    await controller.dispose();
  });
});
