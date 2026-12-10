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
 * An enabled pack loads into the bake worker and the console worker (PACKS.md sections 4.2, 4.3 and 4.6): the real pack
 * loader and the real cores, over fixture packs. There are no real packs yet, so the packs are registered here the
 * way the generated registry (`WORKER_PACKS`) would, and their worker entries are built as a pack builds its own.
 */
import { createPackLoader } from "@forge/packs";
import type { WorkerPackEntry } from "@forge/packs";
import { createPackProvider } from "@forge/ops";
import type { PrimitiveModule } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import { createBakerCore, InitError } from "@forge/worker";
import type { BakeResult, BakerInit } from "@forge/worker";
import { getExtKind } from "@forge/lang";
import { describe, expect, it } from "vitest";
import { createConsoleClient } from "../fl/console-client.js";
import type { ConsoleTransport } from "../fl/console-client.js";
import { createConsoleCore } from "../fl/console-core.js";
import { parseClientMessage } from "../fl/protocol.js";
import type { WorkerMessage } from "../fl/protocol.js";

const echo: PrimitiveModule = {
  primitives: [
    {
      vocab: "fxa",
      name: "echo",
      effect: "( bytes -- bytes )",
      fn: (b: Uint8Array) => b.slice(),
      doc: "Return the data (test fixture).",
      category: "Test",
    } as never,
  ],
};

const FXB = `IN: fxb
: twice ( x:bytes -- bytes ) "Echo twice (test fixture)." doc "Test" category x fxa:echo fxa:echo ;
`;

/** A pack with an internal helper vocabulary `fxh` (no category on its words) used by the public `fxi:shout`. */
const FXH = `IN: fxh
: bang ( x:bytes -- bytes ) x fxa:echo ;
`;
const FXI = `IN: fxi
: shout ( x:bytes -- bytes ) "Echo through a helper (test fixture)." doc "Test" category x fxh:bang ;
`;

function entry(over: Partial<WorkerPackEntry> & Pick<WorkerPackEntry, "load">): WorkerPackEntry {
  return { requires: [], vocabularies: [], kinds: [], effects: [], ...over };
}

/** A registry as `WORKER_PACKS` is: `fxa` (a primitive vocabulary and a kind) and `fxb` (an FL vocabulary on it). */
function registry(log: string[] = []): Record<string, WorkerPackEntry> {
  const kind = {
    kind: "fx-app-kind",
    equals: (a: string, b: string) => a === b,
    sizeOf: (p: string) => p.length,
    toText: (p: string) => p,
  };
  return {
    fxi: entry({
      requires: ["fxa"],
      vocabularies: ["fxh", "fxi"],
      internalVocabularies: ["fxh"],
      load: () =>
        Promise.resolve({
          default: {
            packApi: 1,
            provider: createPackProvider({
              fth: { "../vocab/fxh.fth": FXH, "../vocab/fxi.fth": FXI },
              prims: {},
            }),
            registerKinds: () => undefined,
          },
        }),
    }),
    fxa: entry({
      vocabularies: ["fxa"],
      kinds: ["fx-app-kind"],
      load: () => {
        log.push("load fxa");
        return Promise.resolve({
          default: {
            packApi: 1,
            provider: createPackProvider({
              fth: {},
              prims: { "./prims/fxa.ts": () => Promise.resolve(echo) },
            }),
            registerKinds: (register: (k: typeof kind) => void) => register(kind),
            activate: () => void log.push("activate fxa"),
          },
        });
      },
    }),
    fxb: entry({
      requires: ["fxa"],
      vocabularies: ["fxb"],
      load: () => {
        log.push("load fxb");
        return Promise.resolve({
          default: {
            packApi: 1,
            provider: createPackProvider({ fth: { "../vocab/fxb.fth": FXB }, prims: {} }),
            registerKinds: () => undefined,
            activate: () => void log.push("activate fxb"),
          },
        });
      },
    }),
  };
}

const loaderOver = (packs: Record<string, WorkerPackEntry>) =>
  createPackLoader({ core: createNodeProvider(), packs });

const RECIPE = {
  forge: 1,
  steps: [
    { kind: "op", op: "fxb:twice" },
    { kind: "op", op: "hex:encode", params: { case: "lower", delimiter: "none" } },
  ],
};

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);

async function refused(promise: Promise<unknown>): Promise<InitError> {
  const e = await promise.then(
    () => undefined,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(InitError);
  return e as InitError;
}

describe("the run worker's core over the pack loader", () => {
  it("an enabled pack loads, is echoed in InitInfo, and its ops run", async () => {
    const log: string[] = [];
    const baker = createBakerCore({ packLoader: loaderOver(registry(log)), hardKill: true });
    const info = await baker.init({ packs: ["fxa", "fxb"] });
    expect(info.packs).toEqual(["fxa", "fxb"]);
    expect(info.vocabs).toEqual(expect.arrayContaining(["fxa", "fxb", "hex", "recipe"]));
    expect(log).toEqual(["load fxa", "load fxb", "activate fxa", "activate fxb"]);
    expect(getExtKind("fx-app-kind")).toBeDefined();
    const result: BakeResult = await baker.bake(RECIPE, bytes("hi"), { trust: "trusted" });
    expect(result).toMatchObject({ ok: true, output: { kind: "str", text: "6869" } });
  });

  it("an internal vocabulary of a pack initialises, serves the pack's words and is not an op", async () => {
    const baker = createBakerCore({ packLoader: loaderOver(registry()) });
    await baker.init({ packs: ["fxa", "fxi"] });
    const ok = await baker.bake(
      { forge: 1, steps: [{ kind: "op", op: "fxi:shout" }] },
      bytes("hi"),
      {
        trust: "trusted",
      },
    );
    expect(ok).toMatchObject({ ok: true });
    const hidden = await baker.bake(
      { forge: 1, steps: [{ kind: "op", op: "fxh:bang" }] },
      bytes("hi"),
      {
        trust: "trusted",
      },
    );
    expect(hidden.ok).toBe(false);
  });

  it("with no packs behaviour is core alone: the pack's op is not in the pipeline layer", async () => {
    const log: string[] = [];
    const baker = createBakerCore({ packLoader: loaderOver(registry(log)) });
    const info = await baker.init({ vocabs: "all" });
    expect(info.packs).toEqual([]);
    expect(info.vocabs).not.toContain("fxa");
    expect(log).toEqual([]);
    const result = await baker.bake(RECIPE, bytes("hi"), { trust: "trusted" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("E_RECIPE_INVALID");
  });

  it("refuses what the manifest registry does not know, and an unclosed list, with a reason", async () => {
    const baker = createBakerCore({ packLoader: loaderOver(registry()) });
    expect((await refused(baker.init({ packs: ["ghost"] }))).detail).toEqual({
      reason: "unknown-pack",
      pack: "ghost",
    });
    const open = await refused(baker.init({ packs: ["fxb"] }));
    expect(open.code).toBe("E_PROTOCOL");
    expect(open.detail).toEqual({ reason: "pack-closure", pack: "fxb", missing: ["fxa"] });
  });

  it("refuses a vocabulary of a pack that is not enabled, and one that nobody has", async () => {
    const baker = createBakerCore({ packLoader: loaderOver(registry()) });
    const off = await refused(baker.init({ vocabs: ["fxa"] }));
    expect(off.detail).toEqual({ reason: "unknown-vocab", vocab: "fxa" });
    const on: BakerInit = { vocabs: ["fxb", "hex"], packs: ["fxa", "fxb"] };
    expect((await baker.init(on)).vocabs).toEqual(expect.arrayContaining(["fxa", "fxb", "hex"]));
  });

  it("a pack whose kinds differ from the manifest is refused with pack-kinds", async () => {
    const packs = registry();
    (packs["fxa"] as { kinds: readonly string[] }).kinds = ["fx-app-kind", "fx-other"];
    const baker = createBakerCore({ packLoader: loaderOver(packs) });
    const e = await refused(baker.init({ packs: ["fxa"] }));
    expect(e.detail).toEqual({ reason: "pack-kinds", pack: "fxa", kinds: ["fx-app-kind"] });
  });

  it("a pack that does not load is refused with pack-load", async () => {
    const packs = registry();
    packs["fxa"] = entry({
      vocabularies: ["fxa"],
      load: () => Promise.reject(new Error("Failed to fetch dynamically imported module")),
    });
    const e = await refused(
      createBakerCore({ packLoader: loaderOver(packs) }).init({ packs: ["fxa"] }),
    );
    expect(e.detail).toMatchObject({ reason: "pack-load", pack: "fxa" });
  });

  it("a baker built the old way still works, and refuses a pack id", async () => {
    const { loadBundleNode } = await import("@forge/ops/node");
    const baker = createBakerCore({ loadBundle: loadBundleNode });
    expect((await baker.init()).packs).toEqual([]);
    expect((await refused(baker.init({ packs: ["fxa"] }))).detail["reason"]).toBe("unknown-pack");
  });
});

/** A console transport over the real console core, as the worker would run it. */
function consoleTransport(packs: Record<string, WorkerPackEntry>): ConsoleTransport & {
  fatal: string[];
} {
  const core = createConsoleCore({ packLoader: loaderOver(packs) });
  let handler: ((data: unknown) => void) | undefined;
  let terminated = false;
  const t: ConsoleTransport & { fatal: string[] } = {
    fatal: [],
    post(message) {
      const parsed = parseClientMessage(structuredClone(message));
      if (parsed === null || terminated) return;
      void core.handle(parsed, (m: WorkerMessage) => {
        if (m.type === "fatal") t.fatal.push(m.message);
        if (!terminated) queueMicrotask(() => handler?.(structuredClone(m)));
      });
    },
    onMessage: (h) => {
      handler = h;
    },
    onFailure: () => undefined,
    terminate: () => {
      terminated = true;
    },
  };
  return t;
}

describe("the console worker's core over the pack loader", () => {
  it("loads core and every enabled pack and publishes the catalogue it built", async () => {
    const log: string[] = [];
    const client = createConsoleClient({ createTransport: () => consoleTransport(registry(log)) });
    const init = await client.init([], ["fxa", "fxb"]);
    expect(init.packs).toEqual(["fxa", "fxb"]);
    expect(init.catalogue.ops.map((o) => o.qname)).toEqual(
      expect.arrayContaining(["fxa:echo", "fxb:twice", "hex:encode"]),
    );
    expect(log).toEqual(["load fxa", "load fxb", "activate fxa", "activate fxb"]);
    const ran = await client.run('"hi" fxb:twice');
    expect(ran).toMatchObject({ kind: "result", ok: true });
    // A reset assembles a new runtime, and the packs activate into it.
    await client.reset();
    expect(log.filter((l) => l === "activate fxb")).toHaveLength(2);
    client.dispose();
  });

  it("an internal vocabulary of a pack is not in the console catalogue", async () => {
    const client = createConsoleClient({ createTransport: () => consoleTransport(registry()) });
    const init = await client.init([], ["fxa", "fxi"]);
    const names = init.catalogue.ops.map((o) => o.qname);
    expect(names).toContain("fxi:shout");
    expect(names.some((n) => n.startsWith("fxh:"))).toBe(false);
    expect(await client.run('"hi" fxi:shout')).toMatchObject({ kind: "result", ok: true });
    client.dispose();
  });

  it("with no packs the console is core alone", async () => {
    const log: string[] = [];
    const client = createConsoleClient({ createTransport: () => consoleTransport(registry(log)) });
    const init = await client.init([]);
    expect(init.packs).toEqual([]);
    expect(init.vocabs).not.toContain("fxa");
    expect(log).toEqual([]);
    client.dispose();
  });

  it("a new pack list loads a new bundle in the same worker", async () => {
    const client = createConsoleClient({ createTransport: () => consoleTransport(registry()) });
    expect((await client.init([], ["fxa"])).vocabs).toContain("fxa");
    const next = await client.init([], []);
    expect(next.packs).toEqual([]);
    expect(next.vocabs).not.toContain("fxa");
    expect((await client.init([], ["fxa", "fxb"])).vocabs).toContain("fxb");
    client.dispose();
  });

  it("a refused pack list ends the init with the reason in the message", async () => {
    const client = createConsoleClient({ createTransport: () => consoleTransport(registry()) });
    await expect(client.init([], ["fxb"])).rejects.toThrow(
      /pack-closure: pack 'fxb' requires 'fxa'/,
    );
    client.dispose();
  });

  it("a console built without a pack loader refuses a pack id", async () => {
    const { loadBundleNode } = await import("@forge/ops/node");
    const core = createConsoleCore({ loadBundle: loadBundleNode });
    const out: WorkerMessage[] = [];
    await core.handle({ type: "init", id: 1, units: [], packs: ["fxa"] }, (m) => out.push(m));
    expect(out).toEqual([{ type: "fatal", message: expect.stringContaining("unknown-pack") }]);
    await core.handle({ type: "init", id: 2, units: [], packs: [] }, (m) => out.push(m));
    expect(out.at(-1)).toMatchObject({ type: "ready", packs: [] });
    const neither = createConsoleCore({});
    const bad: WorkerMessage[] = [];
    await neither.handle({ type: "init", id: 1, units: [], packs: [] }, (m) => bad.push(m));
    expect(bad[0]).toMatchObject({ type: "fatal" });
  });
});
