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
import { getExtKind } from "@forge/lang";
import type { ExtKind } from "@forge/lang";
import { PackConflictError, PackInitError, createPackProvider } from "@forge/ops";
import type { PrimitiveModule, WorkerPack, WorkerPackHost } from "@forge/ops";
import { describe, expect, test } from "vitest";
import { createPackLoader } from "../src/loader.js";
import type { WorkerPackEntry } from "../src/loader.js";
import { PACK_API } from "../src/names.js";

// Fixture packs, registered for the tests: there are no real packs yet. A pack is a registry entry and the
// `WorkerPack` its `load` returns, built as a pack's worker entry builds it, with `createPackProvider`.

const fth = (vocab: string, body = ""): string => `IN: ${vocab}\n${body}\n`;
const op = (name: string, deps = ""): string =>
  `: ${name} ( s:str -- str ) "An op." doc "Fixture" category s ${deps} ;`;
const prim = (vocab: string): PrimitiveModule => ({
  primitives: [
    {
      vocab,
      name: "echo",
      effect: "( bytes -- bytes )",
      fn: (b: Uint8Array) => b.slice(),
      doc: "test",
      category: "Test",
    } as never,
  ],
});
const kindOf = (kind: string): ExtKind<string> => ({
  kind,
  equals: (a, b) => a === b,
  sizeOf: (p) => p.length,
  toText: (p) => p,
});

interface FixtureOptions {
  readonly requires?: readonly string[];
  readonly vocabularies?: readonly string[];
  readonly kinds?: readonly string[];
  /** The files of the pack's provider, by vocabulary. */
  readonly fth?: Readonly<Record<string, string>>;
  readonly prims?: readonly string[];
  /** The kinds the pack really registers (default: `kinds`). */
  readonly registers?: readonly string[];
  readonly activate?: WorkerPack["activate"];
  readonly load?: () => Promise<unknown>;
}

interface Counted extends WorkerPackEntry {
  loads: number;
}

function fixture(opts: FixtureOptions): Counted {
  const kinds = opts.kinds ?? [];
  const entry: Counted = {
    requires: opts.requires ?? [],
    vocabularies: opts.vocabularies ?? Object.keys(opts.fth ?? {}),
    kinds,
    effects: [],
    loads: 0,
    load: () => {
      entry.loads++;
      if (opts.load !== undefined) return opts.load();
      const pack: WorkerPack = {
        packApi: PACK_API,
        provider: createPackProvider({
          fth: Object.fromEntries(Object.entries(opts.fth ?? {}).map(([v, t]) => [`${v}.fth`, t])),
          prims: Object.fromEntries(
            (opts.prims ?? []).map((v) => [`./prims/${v}.ts`, () => Promise.resolve(prim(v))]),
          ),
        }),
        registerKinds(register) {
          for (const k of opts.registers ?? kinds) register(kindOf(k));
        },
        ...(opts.activate === undefined ? {} : { activate: opts.activate }),
      };
      // A module namespace, as the generated registry's `import()` returns.
      return Promise.resolve({ default: pack });
    },
  };
  return entry;
}

const core = createPackProvider({
  fth: { "cx.fth": fth("cx", op("idc")) },
  prims: { "./prims/cp.ts": () => Promise.resolve(prim("cp")) },
});

/** Registry: `fxa` (a prims-only vocabulary and a kind), `fxb` (requires `fxa`, an .fth vocabulary that uses it). */
function registry(): Record<string, Counted> {
  return {
    fxa: fixture({ vocabularies: ["fxa"], prims: ["fxa"], kinds: ["fx-a-kind"] }),
    fxb: fixture({
      requires: ["fxa"],
      fth: { fxb: fth("fxb", op("louder", "fxa:echo")) },
      kinds: ["fx-b-kind"],
    }),
    fxc: fixture({ fth: { fxc: fth("fxc", op("plain")) } }),
  };
}

async function refusal(promise: Promise<unknown>): Promise<PackInitError> {
  const e = await promise.then(
    () => undefined,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(PackInitError);
  return e as PackInitError;
}

describe("createPackLoader: the pack list", () => {
  test("an id that is not in the registry is refused with unknown-pack", async () => {
    const loader = createPackLoader({ core, packs: registry() });
    const e = await refusal(loader.loadBundle("all", ["fxa", "ghost"]));
    expect(e.reason).toBe("unknown-pack");
    expect(e.detail).toEqual({ pack: "ghost" });
  });

  test("an inherited property name is not a pack", async () => {
    const loader = createPackLoader({ core, packs: registry() });
    const e = await refusal(loader.loadBundle("all", ["constructor"]));
    expect(e.reason).toBe("unknown-pack");
  });

  test("a list that is not closed under requires is refused with pack-closure and is not repaired", async () => {
    const packs = registry();
    const loader = createPackLoader({ core, packs });
    const e = await refusal(loader.loadBundle("all", ["fxb"]));
    expect(e.reason).toBe("pack-closure");
    expect(e.detail).toEqual({ pack: "fxb", missing: ["fxa"] });
    expect(packs["fxa"]?.loads).toBe(0);
    expect(packs["fxb"]?.loads).toBe(0);
  });

  test("a pack that requires itself is refused with pack-closure", async () => {
    const packs = { loop: fixture({ requires: ["loop"] }) };
    const e = await refusal(createPackLoader({ core, packs }).loadBundle("all", ["loop"]));
    expect(e.reason).toBe("pack-closure");
    expect(e.detail["pack"]).toBe("loop");
  });

  test("two packs that provide one vocabulary clash", async () => {
    const packs = {
      p1: fixture({ vocabularies: ["same"], prims: ["same"] }),
      p2: fixture({ vocabularies: ["same"], prims: ["same"] }),
    };
    const e = await refusal(createPackLoader({ core, packs }).loadBundle("all", ["p1", "p2"]));
    expect(e).toBeInstanceOf(PackConflictError);
    expect(e.reason).toBe("pack-conflict");
    expect(e.detail["vocab"]).toBe("same");
  });

  test("two packs that own one kind clash", async () => {
    const packs = { p1: fixture({ kinds: ["twice"] }), p2: fixture({ kinds: ["twice"] }) };
    const e = await refusal(createPackLoader({ core, packs }).loadBundle("all", ["p1", "p2"]));
    expect(e.reason).toBe("pack-conflict");
    expect(e.detail["kind"]).toBe("twice");
  });

  test("two sources that provide one file clash when the vocabulary lists did not say so", async () => {
    const packs = {
      p1: fixture({ vocabularies: ["one"], fth: { dup: fth("dup") } }),
      p2: fixture({ vocabularies: ["two"], fth: { dup: fth("dup") } }),
    };
    const e = await refusal(createPackLoader({ core, packs }).loadBundle("all", ["p1", "p2"]));
    expect(e).toBeInstanceOf(PackConflictError);
    expect(e.detail).toEqual({ vocab: "dup" });
  });

  test("a pack may not provide a file that core provides", async () => {
    const packs = { p1: fixture({ fth: { cx: fth("cx") } }) };
    const e = await refusal(createPackLoader({ core, packs }).loadBundle("all", ["p1"]));
    expect(e.reason).toBe("pack-conflict");
    expect(e.detail).toEqual({ vocab: "cx" });
  });
});

describe("createPackLoader: loading", () => {
  test("no pack is core alone, and a pack's vocabulary is not scanned", async () => {
    const packs = registry();
    const bundle = await createPackLoader({ core, packs }).loadBundle("all", []);
    expect(bundle.vocabs).toEqual(["cp", "cx"]);
    expect(bundle.packs).toEqual([]);
    expect(Object.values(packs).map((p) => p.loads)).toEqual([0, 0, 0]);
  });

  test('"all" loads core plus the enabled packs, dependencies first, and never a pack that is off', async () => {
    const packs = registry();
    const bundle = await createPackLoader({ core, packs }).loadBundle("all", ["fxb", "fxa"]);
    expect(bundle.packs).toEqual(["fxa", "fxb"]);
    expect(bundle.vocabs).toEqual(["cp", "cx", "fxa", "fxb"]);
    expect(bundle.primitives.map((d) => `${d.vocab}:${d.name}`)).toEqual(["cp:echo", "fxa:echo"]);
    expect(packs["fxc"]?.loads).toBe(0);
  });

  test("the registered kinds are in the process registry", async () => {
    await createPackLoader({ core, packs: registry() }).loadBundle("all", ["fxa"]);
    expect(getExtKind("fx-a-kind")?.kind).toBe("fx-a-kind");
  });

  test("named vocabularies load only the packs that own them, and what those require", async () => {
    const packs = registry();
    const loader = createPackLoader({ core, packs });
    expect((await loader.loadBundle(["cx"], ["fxa", "fxb", "fxc"])).packs).toEqual([]);
    expect(Object.values(packs).map((p) => p.loads)).toEqual([0, 0, 0]);
    expect((await loader.loadBundle(["fxa"], ["fxa", "fxb", "fxc"])).packs).toEqual(["fxa"]);
    const b = await loader.loadBundle(["fxb"], ["fxa", "fxb", "fxc"]);
    expect(b.packs).toEqual(["fxa", "fxb"]);
    expect(b.vocabs).toEqual(["fxa", "fxb"]);
    expect(packs["fxc"]?.loads).toBe(0);
  });

  test("a pack's entry is loaded once per loader, however many bundles are asked for", async () => {
    const packs = registry();
    const loader = createPackLoader({ core, packs });
    await loader.loadBundle("all", ["fxa"]);
    await loader.loadBundle(["fxa"], ["fxa"]);
    await loader.loadBundle("all", ["fxa", "fxb"]);
    expect(packs["fxa"]?.loads).toBe(1);
    expect(packs["fxb"]?.loads).toBe(1);
  });

  test("a vocabulary that is neither core nor in an enabled pack is unknown-vocab", async () => {
    const loader = createPackLoader({ core, packs: registry() });
    const e = await refusal(loader.loadBundle(["fxa"], []));
    expect(e.reason).toBe("unknown-vocab");
    expect(e.detail).toEqual({ vocab: "fxa" });
    const g = await refusal(loader.loadBundle(["cx", "nothing"], ["fxa"]));
    expect(g.detail).toEqual({ vocab: "nothing" });
  });

  test("a core unit that uses a disabled pack's vocabulary fails the scan, as it should", async () => {
    const leaky = createPackProvider({
      fth: { "cz.fth": fth("cz", op("bad", "fxa:echo")) },
      prims: {},
    });
    const loader = createPackLoader({ core: leaky, packs: registry() });
    await expect(loader.loadBundle("all", [])).rejects.toThrow(/unknown vocabulary 'fxa'/);
    expect((await loader.loadBundle("all", ["fxa"])).vocabs).toEqual(["cz", "fxa"]);
  });

  test("the same pack list asked twice is one scan; a different list is another", async () => {
    let listed = 0;
    const counting = {
      fthFiles: () => {
        listed++;
        return core.fthFiles();
      },
      primitiveLoaders: () => core.primitiveLoaders(),
    };
    const loader = createPackLoader({ core: counting, packs: registry() });
    await loader.loadBundle("all", ["fxa"]);
    await loader.loadBundle("all", ["fxa"]);
    expect(listed).toBe(1);
    await loader.loadBundle("all", ["fxa", "fxb"]);
    expect(listed).toBe(2);
  });
});

describe("createPackLoader: a pack that fails", () => {
  test("a worker entry that does not load is pack-load with the message", async () => {
    const packs = { bad: fixture({ load: () => Promise.reject(new Error("chunk missing")) }) };
    const loader = createPackLoader({ core, packs });
    const e = await refusal(loader.loadBundle("all", ["bad"]));
    expect(e.reason).toBe("pack-load");
    expect(e.detail).toEqual({ pack: "bad", message: "chunk missing" });
    // A failed load is not remembered: the next ask tries again.
    await refusal(loader.loadBundle("all", ["bad"]));
    expect(packs.bad.loads).toBe(2);
  });

  test("a module that is not a WorkerPack, or has another pack API, is pack-load", async () => {
    for (const mod of [{}, { default: { packApi: PACK_API + 1 } }, null, 7]) {
      const packs = { bad: fixture({ load: () => Promise.resolve(mod) }) };
      const e = await refusal(createPackLoader({ core, packs }).loadBundle("all", ["bad"]));
      expect(e.reason).toBe("pack-load");
      expect(e.detail["pack"]).toBe("bad");
    }
  });

  test("a registerKinds that throws is pack-load", async () => {
    const packs = {
      bad: fixture({
        kinds: ["boom-kind"],
        load: () =>
          Promise.resolve({
            packApi: PACK_API,
            provider: core,
            registerKinds: () => {
              throw new Error("no kinds today");
            },
          }),
      }),
    };
    const e = await refusal(createPackLoader({ core, packs }).loadBundle("all", ["bad"]));
    expect(e.reason).toBe("pack-load");
    expect(e.detail["message"]).toBe("no kinds today");
  });

  test("a kind that the registry refuses is pack-load", async () => {
    const packs = {
      bad: fixture({ kinds: ["NotKebab"] }),
    };
    const e = await refusal(createPackLoader({ core, packs }).loadBundle("all", ["bad"]));
    expect(e.reason).toBe("pack-load");
  });

  test("kinds other than the manifest's are pack-kinds, and none of them is registered", async () => {
    const packs = {
      extra: fixture({ kinds: ["listed-kind"], registers: ["listed-kind", "unlisted-kind"] }),
      short: fixture({ kinds: ["wanted-kind"], registers: [] }),
      twice: fixture({ kinds: ["dup-kind"], registers: ["dup-kind", "dup-kind"] }),
    };
    const loader = createPackLoader({ core, packs });
    const extra = await refusal(loader.loadBundle("all", ["extra"]));
    expect(extra.reason).toBe("pack-kinds");
    expect(extra.detail).toEqual({ pack: "extra", kinds: ["listed-kind", "unlisted-kind"] });
    expect(getExtKind("listed-kind")).toBeUndefined();
    expect(getExtKind("unlisted-kind")).toBeUndefined();
    const short = await refusal(loader.loadBundle("all", ["short"]));
    expect(short.detail).toEqual({ pack: "short", kinds: [] });
    expect((await refusal(loader.loadBundle("all", ["twice"]))).reason).toBe("pack-kinds");
  });

  test("a module evaluated twice registers cleanly: a second loader re-registers the same kinds", async () => {
    const make = () => registry();
    await createPackLoader({ core, packs: make() }).loadBundle("all", ["fxa"]);
    const first = getExtKind("fx-a-kind");
    await createPackLoader({ core, packs: make() }).loadBundle("all", ["fxa", "fxb"]);
    expect(getExtKind("fx-a-kind")).toBeDefined();
    expect(getExtKind("fx-a-kind")).not.toBe(first);
    expect(getExtKind("fx-b-kind")).toBeDefined();
  });
});

describe("createPackLoader: activate", () => {
  const host = (): WorkerPackHost =>
    ({
      runtime: {},
      catalogue: {},
      enabledPacks: ["fxa", "fxb"],
      onBake: () => undefined,
    }) as unknown as WorkerPackHost;

  test("runs each loaded pack's activate, in dependency order, with the host", async () => {
    const seen: string[] = [];
    const h = host();
    const packs = {
      fxa: fixture({
        vocabularies: ["fxa"],
        prims: ["fxa"],
        activate: (x) => void seen.push(`a${String(x === h)}`),
      }),
      fxb: fixture({
        requires: ["fxa"],
        fth: { fxb: fth("fxb") },
        activate: async () => {
          await Promise.resolve();
          seen.push("b");
        },
      }),
      fxc: fixture({ fth: { fxc: fth("fxc") } }),
    };
    const bundle = await createPackLoader({ core, packs }).loadBundle("all", ["fxb", "fxa"]);
    await bundle.activate(h);
    expect(seen).toEqual(["atrue", "b"]);
  });

  test("a throwing activate is pack-load naming the pack", async () => {
    const packs = {
      fxa: fixture({
        prims: ["fxa"],
        activate: () => {
          throw new Error("no activation");
        },
      }),
    };
    const bundle = await createPackLoader({ core, packs }).loadBundle("all", ["fxa"]);
    const e = await refusal(bundle.activate(host()));
    expect(e.reason).toBe("pack-load");
    expect(e.detail).toEqual({ pack: "fxa", message: "no activation" });
  });

  test("a bundle without packs activates nothing", async () => {
    const bundle = await createPackLoader({ core, packs: registry() }).loadBundle("all", []);
    await expect(bundle.activate(host())).resolves.toBeUndefined();
  });
});

describe("createPackLoader: conversions", () => {
  const conversion = { from: "table", to: "relation", op: "fxc:plain" };

  test("the bundle carries the conversions of the loaded packs, and none for a pack that is off", async () => {
    const packs = registry();
    packs["fxc"] = { ...(packs["fxc"] as Counted), conversions: [conversion] };
    const loader = createPackLoader({ core, packs });
    expect((await loader.loadBundle("all", ["fxc"])).conversions).toEqual([conversion]);
    expect((await loader.loadBundle("all", ["fxa"])).conversions).toEqual([]);
    expect((await loader.loadBundle("all", [])).conversions).toEqual([]);
  });
});

describe("createPackLoader: worker entries are imported at once", () => {
  const ids = ["pa", "pb", "pc"];
  const turn = (): Promise<void> => new Promise((done) => setTimeout(done, 0));

  interface Gate {
    ok(): void;
    fail(e: Error): void;
  }

  /** `pa`, `pb` (requires `pa`) and `pc`, each with one kind; every `load` waits for its gate. */
  function gated(prefix: string): {
    readonly packs: Record<string, WorkerPackEntry>;
    readonly gates: Record<string, Gate>;
    readonly called: string[];
    readonly registrations: string[];
  } {
    const gates: Record<string, Gate> = {};
    const called: string[] = [];
    const registrations: string[] = [];
    const packs = Object.fromEntries(
      ids.map((id) => {
        const kind = `${prefix}-${id}`;
        const inner = fixture({ kinds: [kind] });
        const entry: WorkerPackEntry = {
          ...inner,
          requires: id === "pb" ? ["pa"] : [],
          load: async () => {
            called.push(id);
            await new Promise<void>((ok, fail) => {
              gates[id] = { ok, fail };
            });
            const { default: pack } = (await inner.load()) as { default: WorkerPack };
            return {
              ...pack,
              registerKinds(register: (k: ExtKind<unknown>) => void): void {
                registrations.push(id);
                pack.registerKinds(register);
              },
            };
          },
        };
        return [id, entry] as const;
      }),
    );
    return { packs, gates, called, registrations };
  }

  test("every entry is asked for before any has to resolve, and concurrent calls share them", async () => {
    const { packs, gates, called } = gated("once");
    const loader = createPackLoader({ core, packs });
    const first = loader.loadBundle("all", ids);
    const second = loader.loadBundle("all", ids);
    await turn();
    expect(called).toEqual(ids);
    for (const id of ids) gates[id]?.ok();
    await expect(first).resolves.toMatchObject({ packs: ids });
    await expect(second).resolves.toMatchObject({ packs: ids });
    expect(called).toEqual(ids);
  });

  test("kinds are registered in dependency order, whatever resolves first", async () => {
    const { packs, gates, registrations } = gated("order");
    const bundle = createPackLoader({ core, packs }).loadBundle("all", ids);
    await turn();
    for (const id of [...ids].reverse()) {
      expect(registrations).toEqual([]);
      gates[id]?.ok();
      await turn();
    }
    await bundle;
    expect(registrations).toEqual(ids);
  });

  test("the failure reported is the first in order, and a retry works", async () => {
    const { packs, gates, called } = gated("retry");
    const loader = createPackLoader({ core, packs });
    const failed = refusal(loader.loadBundle("all", ids));
    await turn();
    gates["pc"]?.fail(new Error("pc failed"));
    await turn();
    gates["pb"]?.fail(new Error("pb failed"));
    await turn();
    gates["pa"]?.ok();
    expect((await failed).detail).toEqual({ pack: "pb", message: "pb failed" });

    called.length = 0;
    const again = loader.loadBundle("all", ids);
    await turn();
    expect(called).toEqual(["pb", "pc"]);
    gates["pb"]?.ok();
    gates["pc"]?.ok();
    await expect(again).resolves.toMatchObject({ packs: ids });
  });

  test("a failed dependency leaves the kinds of its dependants unregistered", async () => {
    const { packs, gates, registrations } = gated("dep");
    const failed = refusal(createPackLoader({ core, packs }).loadBundle("all", ids));
    await turn();
    gates["pc"]?.ok();
    gates["pb"]?.ok();
    await turn();
    gates["pa"]?.fail(new Error("pa failed"));
    expect((await failed).detail).toEqual({ pack: "pa", message: "pa failed" });
    expect(registrations).toEqual([]);
    for (const id of ids) expect(getExtKind(`dep-${id}`)).toBeUndefined();
  });
});
