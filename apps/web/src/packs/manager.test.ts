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

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Recipe } from "@forge/recipe";
import { getViewer, renderExt, resetViewers, viewerState } from "../io/viewers.js";
import type { ExtOutput } from "../io/viewers.js";
import { createMemoryDatabase } from "../persist/db.js";
import type { Database } from "../persist/db.js";
import { createActions, createAppStore } from "../state/actions.js";
import { DEFAULT_LAYOUT } from "../state/layout.js";
import { fakeCatalogue, fakeFragment, fakePack } from "./fixtures.js";
import { getHelper, loadHelper, resetHelpers } from "./helpers.js";
import { createPacksManager } from "./manager.js";
import type { ManagedPack } from "./manager.js";
import { resetStubs } from "./stubs.js";
import { loadDoc, saveDoc } from "./store.js";
import { recipeCatalogue } from "./view.js";

const core = fakeCatalogue({ core: ["a", "b"] });

function persistent(db: Database): Database {
  return { ...db, persistent: true };
}

function setup(
  packs: readonly ManagedPack[],
  options: { db?: Database; fail?: ReadonlySet<string>; calls?: string[] } = {},
) {
  const store = createAppStore({ layout: { ...DEFAULT_LAYOUT }, theme: "system" });
  const actions = createActions(store, false);
  const db = options.db ?? persistent(createMemoryDatabase());
  actions.setPacks({ coreVersion: core.version });
  actions.setCatalogue(core);
  const fetchFragment = vi.fn(async (url: string) => {
    options.calls?.push(url);
    const pack = packs.find((p) => url === `/packs/${p.id}/catalogue.json`) as ManagedPack;
    if (options.fail?.has(pack.id) === true) throw new Error("HTTP 404");
    return fakeFragment(pack);
  });
  const manager = createPacksManager({ store, actions, db, packs, fetchFragment, now: () => 99 });
  return { store, actions, db, manager, fetchFragment };
}

const opRecipe = (op: string): Recipe => ({ forge: 1, steps: [{ kind: "op", op }] }) as Recipe;
const vocabsOf = (s: ReturnType<typeof setup>["store"]): string[] => {
  const c = s.get().catalogue;
  return c.status === "ready" ? [...new Set(c.catalogue.ops.map((o) => o.vocab))].sort() : [];
};

beforeEach(() => {
  resetViewers();
  resetHelpers();
  resetStubs();
});

describe("a build with no packs", () => {
  it("changes nothing: the catalogue keeps its identity and there is no index", async () => {
    const { store, manager } = setup([]);
    await manager.start();
    const p = store.get().packs;
    expect(p.ready).toBe(true);
    expect(p.index).toBeNull();
    expect(p.enabled).toEqual([]);
    const c = store.get().catalogue;
    expect(c.status === "ready" && c.catalogue === core).toBe(true);
    expect(recipeCatalogue(store.get())).toBe(core);
  });
});

describe("enable and disable", () => {
  const a = fakePack({ id: "a" });
  const b = fakePack({ id: "b", requires: ["a"] });

  it("starts with every pack off and fetches nothing", async () => {
    const calls: string[] = [];
    const { store, manager } = setup([a, b], { calls });
    await manager.start();
    expect(store.get().packs.status).toEqual({ a: "off", b: "off" });
    expect(calls).toEqual([]);
    expect(vocabsOf(store)).toEqual(["core"]);
  });

  it("enabling a pack stores the grant, merges the fragment and updates the index", async () => {
    const { store, manager, db, actions } = setup([a, b]);
    await manager.start();
    await manager.setPackEnabled("a", true);
    const s = store.get();
    expect(s.packs.status.a).toBe("on");
    expect(s.packs.enabled).toEqual(["a"]);
    expect(vocabsOf(store)).toEqual(["av", "core"]);
    expect(s.packs.index?.enabled.has("a")).toBe(true);
    const doc = await loadDoc(db);
    expect(doc.packs.a).toEqual({
      enabled: true,
      version: "0.1.0",
      granted: { effects: [], csp: {} },
      at: 99,
    });
    expect(doc.pending).toBeNull();
    // The recipe view carries the core version (PK9).
    const view = recipeCatalogue(s);
    expect(view?.version).toBe(core.version);
    expect(view?.ops.some((o) => o.vocab === "av")).toBe(true);
    void actions;
  });

  it("an op of a pack that is off is pack-not-enabled, and valid once the pack is on", async () => {
    const { store, actions, manager } = setup([a]);
    await manager.start();
    actions.setRecipe(opRecipe("av:one"));
    expect(store.get().issues.map((i) => i.code)).toContain("pack-not-enabled");
    await manager.setPackEnabled("a", true);
    expect(store.get().issues.map((i) => i.code)).not.toContain("pack-not-enabled");
    expect(store.get().issues.map((i) => i.code)).not.toContain("unknown-op");
    await manager.setPackEnabled("a", false);
    expect(store.get().issues.map((i) => i.code)).toContain("pack-not-enabled");
  });

  it("persists per browser: a new manager over the same database sees the pack on", async () => {
    const first = setup([a, b]);
    await first.manager.start();
    await first.manager.setPackEnabled("b", true);
    expect(first.store.get().packs.enabled).toEqual(["a", "b"]);
    first.manager.dispose();
    const second = setup([a, b], { db: first.db });
    await second.manager.start();
    expect(second.store.get().packs.status).toEqual({ a: "on", b: "on" });
    expect(second.store.get().packs.enabled).toEqual(["a", "b"]);
    expect(vocabsOf(second.store)).toEqual(["av", "bv", "core"]);
  });

  it("enabling a pack also enables what it requires, and says so in enableClosure", async () => {
    const { store, manager } = setup([a, b]);
    await manager.start();
    expect(manager.enableClosure("b")).toEqual(["a", "b"]);
    await manager.setPackEnabled("b", true);
    expect(store.get().packs.status).toEqual({ a: "on", b: "on" });
    expect(manager.enableClosure("b")).toEqual([]);
  });

  it("disabling a pack also disables what requires it, and keeps the records", async () => {
    const { store, manager, db } = setup([a, b]);
    await manager.start();
    await manager.setPackEnabled("b", true);
    expect(manager.disableClosure("a")).toEqual(["a", "b"]);
    await manager.setPackEnabled("a", false);
    expect(store.get().packs.status).toEqual({ a: "off", b: "off" });
    expect(store.get().packs.enabled).toEqual([]);
    expect(vocabsOf(store)).toEqual(["core"]);
    const doc = await loadDoc(db);
    expect(doc.packs.a?.enabled).toBe(false);
    expect(doc.packs.b?.enabled).toBe(false);
  });

  it("announces the change", async () => {
    const { store, manager } = setup([a]);
    await manager.start();
    await manager.setPackEnabled("a", true);
    expect(store.get().ui.announcement.text).toBe("A pack is on. 2 operations added.");
    await manager.setPackEnabled("a", false);
    expect(store.get().ui.announcement.text).toBe("A pack is off. 2 operations removed.");
  });

  it("re-merges when a later catalogue (the console's, with user ops) lacks the pack's ops", async () => {
    const { store, actions, manager } = setup([a]);
    await manager.start();
    await manager.setPackEnabled("a", true);
    actions.setCatalogue(fakeCatalogue({ core: ["a", "b"], user: ["w"] }));
    expect(vocabsOf(store)).toEqual(["av", "core", "user"]);
  });

  it("ignores an unknown id", async () => {
    const { store, manager } = setup([a]);
    await manager.start();
    await manager.setPackEnabled("nope", true);
    expect(store.get().packs.status).toEqual({ a: "off" });
  });
});

describe("the states", () => {
  const a = fakePack({ id: "a" });
  const b = fakePack({ id: "b", requires: ["a"] });

  it("unavailable: the store has a record for a pack that this build lacks, and it stays in the store", async () => {
    const db = persistent(createMemoryDatabase());
    await saveDoc(db, {
      v: 1,
      packs: { ghost: { enabled: true, version: "9", granted: { effects: [], csp: {} }, at: 1 } },
      pending: null,
    });
    const { store, manager } = setup([a], { db });
    await manager.start();
    expect(store.get().packs.status.ghost).toBe("unavailable");
    expect(store.get().packs.enabled).toEqual([]);
    await manager.setPackEnabled("a", true);
    expect((await loadDoc(db)).packs.ghost?.enabled).toBe(true);
  });

  it("needs-review: this build asks for more than was granted, and it stays off until Enable", async () => {
    const wider = fakePack({ id: "a", effects: ["+media"] });
    const db = persistent(createMemoryDatabase());
    await saveDoc(db, {
      v: 1,
      packs: { a: { enabled: true, version: "0.0.9", granted: { effects: [], csp: {} }, at: 1 } },
      pending: null,
    });
    const calls: string[] = [];
    const { store, manager } = setup([wider], { db, calls });
    await manager.start();
    expect(store.get().packs.status.a).toBe("needs-review");
    expect(store.get().packs.enabled).toEqual([]);
    expect(store.get().packs.index?.enabled.has("a")).toBe(false);
    expect(calls).toEqual([]);
    await manager.setPackEnabled("a", true);
    expect(store.get().packs.status.a).toBe("on");
    expect((await loadDoc(db)).packs.a?.granted.effects).toEqual(["+media"]);
  });

  it("blocked: enabled, but a required pack is not on", async () => {
    const db = persistent(createMemoryDatabase());
    await saveDoc(db, {
      v: 1,
      packs: { b: { enabled: true, version: "0.1.0", granted: { effects: [], csp: {} }, at: 1 } },
      pending: null,
    });
    const { store, manager } = setup([a, b], { db });
    await manager.start();
    expect(store.get().packs.status).toEqual({ a: "off", b: "blocked" });
    expect(store.get().packs.enabled).toEqual([]);
    // Turning on the pack it needs is an enable of b: the closure.
    await manager.setPackEnabled("b", true);
    expect(store.get().packs.status).toEqual({ a: "on", b: "on" });
  });

  it("failed: the fragment did not load; the pack is off for the session and what needs it is blocked", async () => {
    const { store, manager, db } = setup([a, b], { fail: new Set(["a"]) });
    await manager.start();
    await manager.setPackEnabled("b", true);
    const p = store.get().packs;
    expect(p.status).toEqual({ a: "failed", b: "blocked" });
    expect(p.message.a).toBe("HTTP 404");
    expect(p.enabled).toEqual([]);
    expect(vocabsOf(store)).toEqual(["core"]);
    expect((await loadDoc(db)).pending).toBeNull();
  });

  it("failed at start-up when an enabled pack's fragment cannot be fetched", async () => {
    const db = persistent(createMemoryDatabase());
    const first = setup([a], { db });
    await first.manager.start();
    await first.manager.setPackEnabled("a", true);
    first.manager.dispose();
    const second = setup([a], { db, fail: new Set(["a"]) });
    await second.manager.start();
    expect(second.store.get().packs.status.a).toBe("failed");
    expect(second.store.get().packs.ready).toBe(true);
  });

  it("failed: a fragment that names a vocabulary the pack does not own is refused", async () => {
    const { store, manager } = setup([a]);
    const bad = vi.fn(async () => fakeCatalogue({ core: ["x"] }));
    const m = createPacksManager({
      store,
      actions: createActions(store, false),
      db: persistent(createMemoryDatabase()),
      packs: [a],
      fetchFragment: bad,
    });
    void manager;
    await m.start();
    await m.setPackEnabled("a", true);
    expect(store.get().packs.status.a).toBe("failed");
    expect(store.get().packs.message.a).toContain("does not own");
  });

  it("failed: a load that never finished (pending) turns the pack off and clears the mark", async () => {
    const db = persistent(createMemoryDatabase());
    await saveDoc(db, {
      v: 1,
      packs: { a: { enabled: true, version: "0.1.0", granted: { effects: [], csp: {} }, at: 1 } },
      pending: "a",
    });
    const calls: string[] = [];
    const first = setup([a], { db, calls });
    await first.manager.start();
    expect(first.store.get().packs.status.a).toBe("failed");
    expect(calls).toEqual([]);
    const doc = await loadDoc(db);
    expect(doc.pending).toBeNull();
    expect(doc.packs.a?.enabled).toBe(false);
    // The next session is simply off; Enable turns it on again.
    first.manager.dispose();
    const second = setup([a], { db });
    await second.manager.start();
    expect(second.store.get().packs.status.a).toBe("off");
    await second.manager.setPackEnabled("a", true);
    expect(second.store.get().packs.status.a).toBe("on");
  });

  it("failed: markFailed (a worker or page entry that did not load) removes the pack from the enabled set", async () => {
    const { store, manager } = setup([a, b]);
    await manager.start();
    await manager.setPackEnabled("b", true);
    manager.markFailed("a", "the module did not load");
    expect(store.get().packs.status).toEqual({ a: "failed", b: "blocked" });
    expect(store.get().packs.enabled).toEqual([]);
    expect(store.get().packs.message.a).toBe("the module did not load");
    // Enable is the way back.
    await manager.setPackEnabled("a", true);
    expect(store.get().packs.status.a).toBe("on");
  });

  it("is loading while a fragment is on its way", async () => {
    const store = createAppStore({ layout: { ...DEFAULT_LAYOUT }, theme: "system" });
    const actions = createActions(store, false);
    actions.setCatalogue(core);
    let release: (c: ReturnType<typeof fakeFragment>) => void = () => undefined;
    const manager = createPacksManager({
      store,
      actions,
      db: persistent(createMemoryDatabase()),
      packs: [a],
      fetchFragment: () => new Promise((resolve) => (release = resolve)),
    });
    await manager.start();
    const pending = manager.setPackEnabled("a", true);
    await vi.waitFor(() => expect(store.get().packs.status.a).toBe("loading"));
    expect(store.get().packs.enabled).toEqual([]);
    release(fakeFragment(a));
    await pending;
    expect(store.get().packs.status.a).toBe("on");
  });

  it("tells the person when storage is not persistent", async () => {
    const { store, manager } = setup([a], { db: createMemoryDatabase() });
    await manager.start();
    expect(store.get().packs.persistent).toBe(false);
  });

  it("reports a write that fails once, and keeps the choice for the session", async () => {
    const db = {
      ...persistent(createMemoryDatabase()),
      put: () => Promise.reject(new Error("full")),
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { store, manager } = setup([a], { db: db as never });
    await manager.start();
    await manager.setPackEnabled("a", true);
    expect(store.get().packs.status.a).toBe("on");
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe("lazy viewer and helper stubs", () => {
  const view = { kind: "k1", noun: "thing", render: () => ({}) as HTMLElement };
  const helper = { kind: "k1", check: () => ({ ok: true as const }) };
  const page = (over: Record<string, unknown> = {}) => ({
    default: {
      packApi: 1,
      viewers: { k1: () => view },
      helpers: { k1: () => helper },
      ...over,
    },
  });
  const kinds = [{ name: "k1", viewer: true, paramHelper: true }];

  it("registers a stub that imports the page entry on first use, once", async () => {
    const loadPage = vi.fn(async () => page());
    const { manager } = setup([fakePack({ id: "a", kinds, loadPage })]);
    await manager.start();
    expect(viewerState("k1")).toBe("missing");
    await manager.setPackEnabled("a", true);
    expect(loadPage).not.toHaveBeenCalled();
    expect(getViewer("k1")).toBeUndefined();
    const h = await loadHelper("k1");
    expect(h).toBe(helper);
    expect(getHelper("k1")).toBe(helper);
    expect(loadPage).toHaveBeenCalledTimes(1);
  });

  it("the viewer stub shows the text form, loads the viewer on first render, and registers it", async () => {
    const loadPage = vi.fn(async () => page());
    const { manager } = setup([fakePack({ id: "a", kinds, loadPage })]);
    await manager.start();
    await manager.setPackEnabled("a", true);
    const node = (): Record<string, unknown> => ({
      children: [] as unknown[],
      setAttribute() {},
      append() {},
    });
    const doc = { createElement: node } as never;
    const output = { kind: "ext", extKind: "k1", text: "t", truncated: false } as ExtOutput;
    renderExt(
      output,
      { place: "output", compact: false, signal: new AbortController().signal },
      { doc },
    );
    expect(viewerState("k1")).toBe("loading");
    await vi.waitFor(() => expect(getViewer("k1")).toBe(view));
    expect(loadPage).toHaveBeenCalledTimes(1);
    await manager.setPackEnabled("a", false);
    expect(getViewer("k1")).toBeUndefined();
  });

  it("removes the stubs and what they loaded when the pack is turned off", async () => {
    const loadPage = vi.fn(async () => page());
    const { manager } = setup([fakePack({ id: "a", kinds, loadPage })]);
    await manager.start();
    await manager.setPackEnabled("a", true);
    await loadHelper("k1");
    await manager.setPackEnabled("a", false);
    expect(getHelper("k1")).toBeUndefined();
    expect(await loadHelper("k1")).toBeNull();
    expect(viewerState("k1")).toBe("missing");
  });

  it("a page entry that fails to import marks the pack failed for the session", async () => {
    const loadPage = vi.fn(async () => {
      throw new Error("chunk 404");
    });
    const { store, manager } = setup([fakePack({ id: "a", kinds, loadPage })]);
    await manager.start();
    await manager.setPackEnabled("a", true);
    expect(await loadHelper("k1")).toBeNull();
    expect(store.get().packs.status.a).toBe("failed");
    expect(store.get().packs.message.a).toBe("chunk 404");
  });

  it("refuses a page entry of the wrong shape, an unknown factory and a helper for another kind", async () => {
    for (const bad of [
      { default: null },
      page({ packApi: 2 }),
      page({ viewers: { k1: 3 } }),
      page({ helpers: {} }),
      page({ helpers: { k1: () => ({ ...helper, kind: "other" }) } }),
    ]) {
      resetHelpers();
      resetStubs();
      const { store, manager } = setup([fakePack({ id: "a", kinds, loadPage: async () => bad })]);
      await manager.start();
      await manager.setPackEnabled("a", true);
      expect(await loadHelper("k1")).toBeNull();
      expect(store.get().packs.status.a).toBe("failed");
      manager.dispose();
    }
  });

  it("a pack with no page entry fails when its stub is used", async () => {
    const { store, manager } = setup([fakePack({ id: "a", kinds })]);
    await manager.start();
    await manager.setPackEnabled("a", true);
    expect(await loadHelper("k1")).toBeNull();
    expect(store.get().packs.status.a).toBe("failed");
  });
});
