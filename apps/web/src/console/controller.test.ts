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
import { loadBundleNode } from "@forge/ops/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createConsoleClient, type ConsoleTransport } from "../fl/console-client.js";
import { createConsoleCore } from "../fl/console-core.js";
import { parseClientMessage } from "../fl/protocol.js";
import { createActions, createAppStore } from "../state/actions.js";
import { DEFAULT_LAYOUT } from "../state/layout.js";
import { createMemoryDatabase, getKv } from "../persist/db.js";
import { createConsoleController, userUnits } from "./controller.js";
import { createFormatStore } from "./format-setting.js";
import { createVariableStore } from "../variables/store.js";
import { createStackStore, KV_CONSOLE_STACK } from "./stack-store.js";

function transport(): ConsoleTransport {
  const core = createConsoleCore({ loadBundle: loadBundleNode });
  let handler: ((d: unknown) => void) | undefined;
  return {
    post(message) {
      const parsed = parseClientMessage(structuredClone(message));
      if (parsed === null) return;
      void core.handle(parsed, (m) => queueMicrotask(() => handler?.(structuredClone(m))));
    },
    onMessage: (h) => void (handler = h),
    onFailure: () => undefined,
    terminate: () => undefined,
  };
}

function setup(db = createMemoryDatabase()) {
  const store = createAppStore({ layout: { ...DEFAULT_LAYOUT }, theme: "system" });
  const actions = createActions(store, false);
  const variables = createVariableStore(() => Promise.resolve(db));
  const client = createConsoleClient({
    createTransport: transport,
    variables: () => variables.list(),
    onRestart: (result) => controller.restarted(result),
  });
  const controller = createConsoleController({
    variables,
    client,
    store,
    actions,
    debounceMs: 5,
    stackStore: createStackStore(() => Promise.resolve(db)),
    formatStore: createFormatStore(() => Promise.resolve(db)),
  });
  return { store, actions, client, controller, db, variables };
}

const texts = (c: ReturnType<typeof setup>["controller"]): string[] =>
  c.getState().entries.map((e) => e.text);

afterEach(() => {
  vi.useRealTimers();
});

describe("console controller", () => {
  it("evaluates lines, keeps the stack, and assembles multi-line definitions", async () => {
    const { controller } = setup();
    await controller.submit("2 3 + .s");
    expect(controller.getState().stack).toEqual(["<1> 5"]);
    await controller.submit(": sq ( n:int -- int )");
    expect(controller.getState().pending).not.toBe("");
    await controller.submit("  n n * ;");
    expect(controller.getState().pending).toBe("");
    await controller.submit("7 sq");
    expect(controller.getState().stack[0]).toMatch(/49/);
    const prompts = controller
      .getState()
      .entries.filter((e) => e.kind === "input")
      .map((e) => e.prompt);
    expect(prompts).toContain("...");
    expect(controller.history.size).toBe(4);
    controller.dispose();
  });

  it("shows errors as text and leaves the stack", async () => {
    const { controller } = setup();
    await controller.submit("5");
    await controller.submit("1 0 /");
    const last = controller.getState().entries.at(-1);
    expect(last?.kind).toBe("error");
    expect(last?.text).toContain("E_DIV_ZERO");
    expect(controller.getState().stack[0]).toMatch(/5/);
    expect(controller.getState().status).toContain("E_DIV_ZERO");
    controller.dispose();
  });

  it("handles meta commands: .help, .clear, .reset", async () => {
    const { controller } = setup();
    await controller.submit("1 2");
    await controller.submit(".help");
    expect(texts(controller).some((t) => t.includes("Meta commands"))).toBe(true);
    await controller.submit(".reset");
    expect(controller.getState().stack).toEqual([]);
    await controller.submit(".clear");
    expect(controller.getState().entries).toEqual([]);
    controller.dispose();
  });

  it("changes the vocabulary through VOCAB", async () => {
    const { controller } = setup();
    await controller.submit("2");
    expect(controller.getState().vocabs).toContain("hex");
    await controller.setVocab("hex");
    expect(controller.getState().vocab).toBe("hex");
    controller.dispose();
  });

  it("publishes the catalogue with user ops and clears the user error", async () => {
    const { controller, store, actions } = setup();
    actions.setUserSource('IN: user\n: sq ( n:int -- int ) "s" doc "c" category n n * ;');
    actions.setUserError("old");
    const off = controller.attach();
    await vi.waitFor(() => {
      const c = store.get().catalogue;
      expect(c.status === "ready" && c.catalogue.ops.some((o) => o.qname === "user:sq")).toBe(true);
    });
    expect(store.get().user.error).toBeNull();
    off();
    controller.dispose();
  });

  it("reports a broken user unit through the store and keeps working", async () => {
    const { controller, store, actions } = setup();
    actions.setUserSource("IN: user\n: broken (");
    const off = controller.attach();
    await vi.waitFor(() => expect(store.get().user.error).toBeTruthy());
    await controller.submit("1 1 +");
    expect(controller.getState().stack[0]).toMatch(/2/);
    off();
    controller.dispose();
  });

  it("starts lazily when the pane opens and reloads when the user words change", async () => {
    const { controller, store, actions } = setup();
    const off = controller.attach();
    await new Promise((r) => setTimeout(r, 20));
    expect(store.get().catalogue.status).toBe("loading");
    actions.setConsoleOpen(true);
    await vi.waitFor(() =>
      expect(controller.getState().entries.some((e) => e.text === "Console ready.")).toBe(true),
    );
    actions.setUserSource('IN: user\n: tw ( n:int -- int ) "s" doc "c" category n n + ;');
    await vi.waitFor(() => {
      const c = store.get().catalogue;
      expect(c.status === "ready" && c.catalogue.ops.some((o) => o.qname === "user:tw")).toBe(true);
    });
    expect(texts(controller).some((t) => t.includes("reloaded"))).toBe(true);
    off();
    controller.dispose();
  });

  it("inspects a word", async () => {
    const { controller } = setup();
    await controller.inspect("core:dup");
    const i = controller.getState().inspector;
    expect(i.status).toBe("done");
    expect(i.meta).toContain("core:dup");
    await controller.inspect("nope:nope");
    expect(controller.getState().inspector.status).toBe("error");
    controller.dispose();
  });
});

describe("userUnits", () => {
  it("is empty for an empty source", () => {
    expect(userUnits("")).toEqual([]);
    expect(userUnits("IN: user")).toEqual([{ name: "user", source: "IN: user" }]);
  });
});

describe("console controller and packs", () => {
  it("sends the enabled packs with its init and reloads a running console when they change", async () => {
    const store = createAppStore({ layout: { ...DEFAULT_LAYOUT }, theme: "system" });
    const actions = createActions(store, false);
    const init = vi.fn(async () => ({
      catalogue: { format: 1, version: "v", vocabs: [], ops: [] },
      vocab: "user",
      vocabs: [],
      userError: null,
      warnings: [],
      packs: [],
    }));
    const client = { init, dispose: () => undefined } as unknown as ReturnType<
      typeof createConsoleClient
    >;
    const controller = createConsoleController({ client, store, actions, debounceMs: 5 });
    const off = controller.attach();
    actions.setPacks({ enabled: [] });
    controller.start();
    await vi.waitFor(() => expect(init).toHaveBeenCalledTimes(1));
    expect(init).toHaveBeenLastCalledWith([], []);
    actions.setPacks({ enabled: ["a"] });
    await vi.waitFor(() => expect(init).toHaveBeenCalledTimes(2));
    expect(init).toHaveBeenLastCalledWith([], ["a"]);
    off();
    controller.dispose();
  });
});

describe("console controller and pipeline options", () => {
  function fake() {
    const store = createAppStore({ layout: { ...DEFAULT_LAYOUT }, theme: "system" });
    const actions = createActions(store, false);
    actions.setPacks({ enabled: ["math"] });
    const run = vi.fn<(source: string, options?: unknown) => Promise<unknown>>().mockResolvedValue({
      kind: "result" as const,
      ok: true,
      output: "out\n",
      stack: [],
      vocab: "user",
      vocabs: [],
    });
    const client = {
      init: async () => ({
        catalogue: { format: 1, version: "v", vocabs: [], ops: [] },
        vocab: "user",
        vocabs: [],
        userError: null,
        warnings: [],
        packs: [],
      }),
      run,
      reset: async () => "user",
      dispose: () => undefined,
    } as unknown as ReturnType<typeof createConsoleClient>;
    const controller = createConsoleController({ client, store, actions });
    const setOptions = (options?: Record<string, string>): void => {
      const rest = { ...store.get().recipe };
      delete (rest as { options?: unknown }).options;
      actions.setRecipe(options === undefined ? rest : { ...rest, options });
    };
    const announced = (): string[] => texts(controller).filter((t) => t.startsWith("Options of"));
    return { run, controller, setOptions, announced };
  }

  it("runs each line with the options at the moment it is submitted, and says when they change", async () => {
    const { run, controller, setOptions, announced } = fake();
    await controller.submit("1");
    expect(run).toHaveBeenLastCalledWith("1", undefined);
    expect(announced()).toEqual([]);

    setOptions({ "math.angle": "deg", "qty.off": "x" });
    const line = controller.submit("2");
    setOptions();
    await line;
    expect(run).toHaveBeenLastCalledWith("2", { "math.angle": "deg" });
    expect(announced()).toEqual(["Options of the pipeline: math.angle deg"]);
    // Before the line's output.
    const all = texts(controller);
    expect(all.indexOf("Options of the pipeline: math.angle deg")).toBeLessThan(
      all.lastIndexOf("out"),
    );

    setOptions({ "math.angle": "deg" });
    await controller.submit("3");
    expect(announced()).toHaveLength(1);

    setOptions();
    await controller.submit("4");
    expect(run).toHaveBeenLastCalledWith("4", undefined);
    expect(announced().at(-1)).toBe("Options of the pipeline: none (the defaults)");
    expect(announced()).toHaveLength(2);
    controller.dispose();
  });

  it("says the options again after a reset", async () => {
    const { controller, setOptions, announced } = fake();
    setOptions({ "math.angle": "deg" });
    await controller.submit("1");
    await controller.submit(".reset");
    await controller.submit("2");
    expect(announced()).toHaveLength(2);
    controller.dispose();
  });

  it("names the pipeline options in .help", async () => {
    const { controller } = fake();
    await controller.submit(".help");
    expect(texts(controller).some((t) => t.includes("options of the current pipeline"))).toBe(true);
    controller.dispose();
  });
});

describe("the number style of the console", () => {
  it("is chosen at the prompt, leaves the values as they are and is kept", async () => {
    const { controller, db } = setup();
    await controller.submit("2.0 3.0 /");
    await controller.submit(".fix 3");
    expect(controller.getState().format).toEqual({ style: "fixed", digits: 3 });
    expect(texts(controller).at(-1)).toBe("Numbers are shown as fixed, 3 digits after the point.");
    expect(controller.getState().panel.levels[0]?.text).toBe("0.6666666666666666");
    await controller.submit("3.0 *");
    expect(controller.getState().panel.levels[0]?.text).toBe("2.0");
    expect(controller.getState().status).toBe("Result: <1> 2.000");
    await controller.submit(".fix many");
    expect(controller.getState().format.digits).toBe(3);
    expect(controller.getState().entries.at(-1)?.kind).toBe("error");

    const next = setup(db).controller;
    next.start();
    await vi.waitFor(() => expect(next.getState().format).toEqual({ style: "fixed", digits: 3 }));
  });

  it("a choice made while the kept one is read stands", async () => {
    const { controller } = setup();
    controller.start();
    await controller.setFormat({ style: "engineering", digits: 2 });
    await controller.submit("1");
    expect(controller.getState().format.style).toBe("engineering");
  });
});

describe("the stack of the console", () => {
  const levels = (c: ReturnType<typeof setup>["controller"]): string[] =>
    c.getState().panel.levels.map((l) => l.text);

  it("has .undo and .last at the prompt", async () => {
    const { controller } = setup();
    await controller.submit("2 3");
    await controller.submit("+");
    await controller.submit(".last");
    expect(levels(controller)).toEqual(["3", "2", "5"]);
    await controller.submit(".undo");
    await controller.submit(".undo");
    expect(levels(controller)).toEqual(["3", "2"]);
    controller.dispose();
  });

  it("stores nothing until the user asks for it", async () => {
    const { controller, db } = setup();
    await controller.submit("1 2 3");
    expect(controller.getState().keepStack).toBe(false);
    expect(await db.getAll("kv")).toEqual([]);
    controller.dispose();
  });

  it("keeps the stack for the next visit, and deletes it when turned off", async () => {
    const { controller, db } = setup();
    await controller.submit("1 2");
    await controller.setKeepStack(true);
    await controller.submit("40 +");
    controller.dispose();

    const next = setup(db).controller;
    next.start();
    await vi.waitFor(() => expect(levels(next)).toEqual(["42", "1"]));
    expect(next.getState().keepStack).toBe(true);
    await next.setKeepStack(false);
    expect(await getKv(db, KV_CONSOLE_STACK)).toBeUndefined();
    await next.submit("9");
    expect(await getKv(db, KV_CONSOLE_STACK)).toBeUndefined();
    next.dispose();
  });

  it("a reset empties the kept stack too", async () => {
    const { controller, db } = setup();
    await controller.submit("1 2");
    await controller.setKeepStack(true);
    await controller.reset();
    expect(await getKv(db, KV_CONSOLE_STACK)).toBe("[]");
    controller.dispose();
  });

  it("keeps variables for the next visit, a reset and a worker that was replaced", async () => {
    const db = createMemoryDatabase();
    const first = setup(db);
    await first.controller.submit('5 "A" sto');
    expect(first.controller.getState().variables).toMatchObject([{ name: "A", text: "5" }]);
    await first.controller.reset();
    await first.controller.submit('"A" rcl');
    expect(first.controller.getState().stack).toEqual(["<1> 5"]);

    const second = setup(db);
    second.controller.start();
    await second.controller.submit('"A" rcl 1 + "A" sto');
    expect(second.controller.getState().variables).toMatchObject([{ name: "A", text: "6" }]);
    second.client.stop();
    await second.controller.submit('"A" rcl');
    expect(second.controller.getState().stack).toEqual(["<1> 6"]);
  });

  it("changes variables from the panel, and the worker follows", async () => {
    const { controller } = setup();
    await controller.submit("7");
    expect(await controller.act({ op: "store", level: 1, name: "2" })).toContain("cannot name");
    expect(await controller.act({ op: "store", level: 1, name: "A" })).toBeNull();
    expect(await controller.renameVariable("A", "pi")).toContain("is a number");
    expect(await controller.renameVariable("A", "B")).toBeNull();
    await controller.submit('"B" rcl');
    expect(controller.getState().stack).toEqual(["<2> 7 7"]);
    await controller.removeVariable("B");
    expect(controller.getState().variableUndo).toBe("deleting B");
    await controller.submit('"B" rcl');
    expect(texts(controller).at(-1)).toContain("no variable named 'B'");
    await controller.undoVariable();
    await controller.submit('"B" rcl');
    expect(controller.getState().panel.depth).toBe(3);
  });
});
