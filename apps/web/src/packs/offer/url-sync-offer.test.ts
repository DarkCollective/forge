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
 * The rule of PK15 (PACKS.md section 7.4, 10.4): no URL, URL parameter or recipe enables a pack. The tests open real
 * share links against the real URL sync, pack manager and offer controller, and read the store and the manager's calls.
 */
import { describe, expect, it, vi } from "vitest";
import { decodeShare, encodeShare } from "@forge/recipe";
import type { Recipe } from "@forge/recipe";
import { fakeTimers } from "../../bake/fake-timers.js";
import { createBakeUiStore } from "../../bake/ui-state.js";
import { createUrlSync } from "../../bake/url-sync.js";
import type { UrlSyncEnv } from "../../bake/url-sync.js";
import { saveDoc } from "../store.js";
import { harness, recipeOf } from "./test-harness.js";

const utf8 = (s: string) => new TextEncoder().encode(s);

async function fragmentFor(recipe: Recipe, input?: string): Promise<string> {
  const enc = await encodeShare({ recipe, ...(input === undefined ? {} : { input: utf8(input) }) });
  if (!enc.ok) throw new Error(enc.error.message);
  return enc.fragment;
}

function fakeEnv(hash: string) {
  const listeners = new Set<() => void>();
  const writes: string[] = [];
  const env = {
    location: { hash, pathname: "/", search: "" },
    history: {
      replaceState(_d: unknown, _u: string, url: string) {
        writes.push(url);
        const i = url.indexOf("#");
        env.location.hash = i < 0 ? "" : url.slice(i);
      },
    },
    addEventListener: (_t: "hashchange", l: () => void) => void listeners.add(l),
    removeEventListener: (_t: "hashchange", l: () => void) => void listeners.delete(l),
  } satisfies UrlSyncEnv & { location: { hash: string } };
  return {
    env,
    writes,
    navigate(next: string) {
      env.location.hash = next;
      for (const l of listeners) l();
    },
  };
}

async function opened(
  hash: string,
  options?: Parameters<typeof harness>[0],
  withOffer = true,
  ready?: Promise<void>,
) {
  const h = harness(options);
  await h.manager.start();
  const bakeUi = createBakeUiStore();
  const timers = fakeTimers();
  const fake = fakeEnv(hash);
  const sync = createUrlSync({
    store: h.store,
    actions: h.actions,
    env: fake.env,
    encode: encodeShare,
    decode: decodeShare,
    ui: bakeUi,
    timers,
    ...(ready === undefined ? {} : { ready }),
    ...(withOffer
      ? { offer: { present: (o) => h.offer.present(o), dismiss: () => h.offer.cancel() } }
      : {}),
  });
  sync.start();
  await sync.idle();
  return { ...h, bakeUi, timers, fake, sync };
}

describe("opening a link that names an op of a pack that is off", () => {
  it("offers, and changes nothing: the pipeline, the store and the pack state stay as they were", async () => {
    const recipe = recipeOf("av:one", "core:a");
    const s = await opened(`#${await fragmentFor(recipe, "hello")}`);
    expect(s.store.get().recipe.steps).toHaveLength(0); // nothing has been opened yet
    expect(s.store.get().ui.dialog).toBe("pack-offer");
    expect(s.ui.get().pending?.recipe.steps.map((x) => (x.kind === "op" ? x.op : x.kind))).toEqual([
      "av:one",
      "core:a",
    ]);
    expect(s.bakeUi.get().notice).toBeNull();
    expect(s.setPackEnabled).not.toHaveBeenCalled();
    expect(s.fetchFragment).not.toHaveBeenCalled();
    expect(await s.stored()).toEqual({});
    expect(s.store.get().packs.status).toMatchObject({ a: "off", b: "off", c: "off" });
    expect(s.store.get().packs.enabled).toEqual([]);
    expect(s.fake.writes).toEqual([]);
  });

  it("does not enable anything however long it waits, and not when the same link is opened again", async () => {
    const hash = `#${await fragmentFor(recipeOf("av:one"))}`;
    const s = await opened(hash);
    s.timers.advance(60_000);
    await s.sync.idle();
    s.fake.navigate(hash);
    await s.sync.idle();
    expect(s.setPackEnabled).not.toHaveBeenCalled();
    expect(await s.stored()).toEqual({});
    expect(s.store.get().packs.enabled).toEqual([]);
  });

  it("a link carries no pack list: extra keys are not read as packs, and cannot name a pack to enable", async () => {
    const good = await fragmentFor(recipeOf("av:one"));
    const s = await opened(`#${good}&packs=c,b&p=c&enable=c&pack=b`);
    expect(s.setPackEnabled).not.toHaveBeenCalled();
    // Whatever the decoder makes of the extra keys, only the pack of the op can be offered.
    if (s.ui.get().pending !== null) {
      expect(s.offer.planFor(s.ui.get().pending!.recipe).actionable).toEqual(["a"]);
    }
    expect(await s.stored()).toEqual({});
  });

  it("a pipeline that names ops of a pack the build does not have is not offered anything", async () => {
    const s = await opened(`#${await fragmentFor(recipeOf("zz:one"))}`);
    expect(s.store.get().ui.dialog).toBeNull();
    expect(s.ui.get().pending).toBeNull();
    expect(s.bakeUi.get().notice?.severity).toBe("error");
    expect(s.setPackEnabled).not.toHaveBeenCalled();
  });

  it("a pipeline with one pack op and one unknown op is an invalid pipeline, not an offer", async () => {
    const s = await opened(`#${await fragmentFor(recipeOf("av:one", "zz:one"))}`);
    expect(s.ui.get().pending).toBeNull();
    expect(s.bakeUi.get().notice?.severity).toBe("error");
  });

  it("Turn on and open turns on the pack of the op and then opens the pipeline and its input, valid", async () => {
    const recipe = recipeOf("bv:one");
    const s = await opened(`#${await fragmentFor(recipe, "hello")}`);
    await s.offer.accept();
    expect(s.store.get().packs.status).toMatchObject({ a: "on", b: "on" });
    expect(s.store.get().recipe.steps.map((x) => (x.kind === "op" ? x.op : x.kind))).toEqual([
      "bv:one",
    ]);
    expect(s.store.get().issues).toEqual([]);
    const tab = s.store.get().inputs.find((t) => t.id === s.store.get().activeInputId);
    expect(new TextDecoder().decode(tab?.bytes)).toBe("hello");
    expect(s.store.get().ui.dialog).toBeNull();
    // The link is left as it was: loading from a link does not rewrite it (the input would be lost).
    s.timers.advance(60_000);
    await s.sync.idle();
    expect(s.fake.writes).toEqual([]);
  });

  it("Open without the pack opens it with pack-not-enabled errors and no pack on", async () => {
    const s = await opened(`#${await fragmentFor(recipeOf("av:one"))}`);
    s.offer.openWithout();
    expect(s.store.get().recipe.steps).toHaveLength(1);
    expect(s.store.get().issues.map((i) => i.code)).toEqual(["pack-not-enabled"]);
    expect(await s.stored()).toEqual({});
    expect(s.store.get().packs.enabled).toEqual([]);
  });

  it("Cancel leaves the document as it was", async () => {
    const s = await opened(`#${await fragmentFor(recipeOf("av:one"))}`);
    const before = s.store.get().recipe;
    s.offer.cancel();
    expect(s.store.get().recipe).toBe(before);
    expect(s.store.get().ui.dialog).toBeNull();
    expect(await s.stored()).toEqual({});
  });

  it("a newer link replaces the waiting offer, and an ordinary link closes it", async () => {
    const s = await opened(`#${await fragmentFor(recipeOf("av:one"))}`);
    s.fake.navigate(`#${await fragmentFor(recipeOf("cv:one"))}`);
    await s.sync.idle();
    expect(s.offer.planFor(s.ui.get().pending!.recipe).items.map((i) => i.id)).toEqual(["c"]);
    s.fake.navigate(`#${await fragmentFor(recipeOf("core:a"))}`);
    await s.sync.idle();
    expect(s.ui.get().pending).toBeNull();
    expect(s.store.get().ui.dialog).toBeNull();
    expect(s.store.get().recipe.steps).toHaveLength(1);
    expect(s.setPackEnabled).not.toHaveBeenCalled();
  });

  it("a pack that was turned on before and is in needs-review is offered for review, not turned on", async () => {
    const db = {
      ...(await import("../../persist/db.js")).createMemoryDatabase(),
      persistent: true,
    };
    await saveDoc(db, {
      v: 1,
      packs: { c: { enabled: true, version: "0.1.0", granted: { effects: [], csp: {} }, at: 1 } },
      pending: null,
    });
    const s = await opened(`#${await fragmentFor(recipeOf("cv:one"))}`, { db });
    expect(s.store.get().packs.status["c"]).toBe("needs-review");
    expect(s.offer.planFor(s.ui.get().pending!.recipe).items[0]?.kind).toBe("review");
    expect(s.setPackEnabled).not.toHaveBeenCalled();
    expect((await s.stored())["c"]?.granted.effects).toEqual([]);
  });

  it("with no offer wired, the link is an error notice as for any other failure (the fallback)", async () => {
    const s = await opened(`#${await fragmentFor(recipeOf("av:one"))}`, undefined, false);
    expect(s.bakeUi.get().notice?.severity).toBe("error");
    expect(s.bakeUi.get().notice?.summary).toContain("packs-needed");
    expect(s.store.get().ui.dialog).toBeNull();
    expect(s.setPackEnabled).not.toHaveBeenCalled();
  });

  it("a build with no packs treats the same link as an unknown op: no offer", async () => {
    const s = await opened(`#${await fragmentFor(recipeOf("av:one"))}`, { packs: [] });
    expect(s.ui.get().pending).toBeNull();
    expect(s.store.get().ui.dialog).toBeNull();
    expect(s.bakeUi.get().notice?.summary).toContain("invalid-recipe");
    expect(vi.isMockFunction(s.setPackEnabled)).toBe(true);
    expect(s.setPackEnabled).not.toHaveBeenCalled();
  });
});

describe("the first link waits for the packs feature", () => {
  it("a link is not decoded before the page's PackIndex exists, so a pack op is offered rather than refused", async () => {
    let release: () => void = () => undefined;
    const ready = new Promise<void>((r) => (release = r));
    const h = harness();
    // The features start together: the manager has not published its index yet when the catalogue is ready.
    const hash = `#${await fragmentFor(recipeOf("av:one"))}`;
    const bakeUi = createBakeUiStore();
    const fake = fakeEnv(hash);
    const sync = createUrlSync({
      store: h.store,
      actions: h.actions,
      env: fake.env,
      encode: encodeShare,
      decode: decodeShare,
      ui: bakeUi,
      timers: fakeTimers(),
      ready,
      offer: { present: (o) => h.offer.present(o), dismiss: () => h.offer.cancel() },
    });
    sync.start();
    await new Promise((r) => setTimeout(r, 5)); // idle() would wait for the gate
    expect(h.store.get().packs.index).toBeNull();
    expect(bakeUi.get().notice).toBeNull();
    expect(h.store.get().ui.dialog).toBeNull();
    await h.manager.start();
    release();
    await sync.idle();
    expect(h.store.get().ui.dialog).toBe("pack-offer");
    expect(bakeUi.get().notice).toBeNull();
    expect(h.setPackEnabled).not.toHaveBeenCalled();
  });
});
