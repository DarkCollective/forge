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
import { describe, expect, it, vi } from "vitest";
import { saveDoc } from "../store.js";
import { harness, recipeOf } from "./test-harness.js";

async function started(options?: Parameters<typeof harness>[0]) {
  const h = harness(options);
  await h.manager.start();
  return h;
}

describe("the offer asks and enables nothing by itself", () => {
  it("present records the offer and opens the dialog: no pack is turned on, nothing is stored", async () => {
    const h = await started();
    const open = vi.fn();
    h.offer.present({ recipe: recipeOf("av:one"), open });
    expect(h.store.get().ui.dialog).toBe("pack-offer");
    expect(h.ui.get().pending).not.toBeNull();
    expect(h.setPackEnabled).not.toHaveBeenCalled();
    expect(h.fetchFragment).not.toHaveBeenCalled();
    expect(await h.stored()).toEqual({});
    expect(h.store.get().packs.enabled).toEqual([]);
    expect(open).not.toHaveBeenCalled();
  });

  it("offerForCurrent (the banner's button) is also only a question", async () => {
    const h = await started();
    h.actions.loadDocument({ recipe: recipeOf("av:one") });
    expect(h.store.get().issues.map((i) => i.code)).toEqual(["pack-not-enabled"]);
    h.offer.offerForCurrent();
    expect(h.store.get().ui.dialog).toBe("pack-offer");
    expect(h.setPackEnabled).not.toHaveBeenCalled();
    expect(await h.stored()).toEqual({});
  });

  it("a pipeline that needs no pack that is off is not offered one", async () => {
    const h = await started();
    h.actions.loadDocument({ recipe: recipeOf("core:a") });
    h.offer.offerForCurrent();
    expect(h.store.get().ui.dialog).toBeNull();
    const open = vi.fn();
    h.offer.present({ recipe: recipeOf("core:a"), open });
    expect(h.store.get().ui.dialog).toBeNull();
    expect(open).toHaveBeenCalledTimes(1); // nothing to ask, so the recipe just opens
    expect(h.setPackEnabled).not.toHaveBeenCalled();
  });
});

describe("Turn on and open", () => {
  it("turns on the pack and the packs it requires, then opens the pipeline valid", async () => {
    const h = await started();
    const recipe = recipeOf("bv:one");
    const open = vi.fn(() => h.actions.loadDocument({ recipe }));
    h.offer.present({ recipe, open });
    await h.offer.accept();
    expect(h.store.get().packs.status).toMatchObject({ a: "on", b: "on", c: "off" });
    expect(open).toHaveBeenCalledTimes(1);
    expect(h.store.get().recipe).toBe(recipe);
    expect(h.store.get().issues).toEqual([]);
    expect(h.store.get().ui.dialog).toBeNull();
    expect(h.ui.get().pending).toBeNull();
    expect(Object.keys(await h.stored()).sort()).toEqual(["a", "b"]);
  });

  it("turns on only the packs the pipeline uses, as the build names them", async () => {
    const h = await started();
    h.offer.present({ recipe: recipeOf("av:one", "cv:two"), open: () => undefined });
    await h.offer.accept();
    expect(h.setPackEnabled.mock.calls).toEqual([
      ["a", true],
      ["c", true],
    ]);
  });

  it("stays open with the failure when a pack does not load, and Try again then works", async () => {
    const fail = new Set(["a"]);
    const h = await started({ fail });
    const open = vi.fn();
    h.offer.present({ recipe: recipeOf("av:one"), open });
    await h.offer.accept();
    expect(open).not.toHaveBeenCalled();
    expect(h.ui.get()).toMatchObject({ busy: false, failed: true });
    expect(h.store.get().ui.dialog).toBe("pack-offer");
    const plan = h.offer.planFor(recipeOf("av:one"));
    expect(plan.items[0]).toMatchObject({ id: "a", kind: "retry", failure: "HTTP 404" });
    fail.clear();
    await h.offer.accept();
    expect(open).toHaveBeenCalledTimes(1);
    expect(h.store.get().packs.status["a"]).toBe("on");
    expect(h.store.get().ui.dialog).toBeNull();
  });

  it("a pack in needs-review is turned on with the grant of this build, after a click", async () => {
    const h = harness();
    await saveDoc(h.db, {
      v: 1,
      packs: { c: { enabled: true, version: "0.1.0", granted: { effects: [], csp: {} }, at: 1 } },
      pending: null,
    });
    await h.manager.start();
    expect(h.store.get().packs.status["c"]).toBe("needs-review");
    h.offer.present({ recipe: recipeOf("cv:one"), open: () => undefined });
    expect(h.offer.planFor(recipeOf("cv:one")).items[0]).toMatchObject({
      kind: "review",
      capabilities: [
        "decodes and encodes images, audio and video in your browser",
        "plays audio and video that it produces",
      ],
    });
    expect(h.setPackEnabled).not.toHaveBeenCalled();
    await h.offer.accept();
    expect(h.store.get().packs.status["c"]).toBe("on");
    expect((await h.stored())["c"]?.granted.effects).toEqual(["+media"]);
  });

  it("a blocked pack turns on the pack it needs", async () => {
    const h = harness();
    await saveDoc(h.db, {
      v: 1,
      packs: { b: { enabled: true, version: "0.1.0", granted: { effects: [], csp: {} }, at: 1 } },
      pending: null,
    });
    await h.manager.start();
    expect(h.store.get().packs.status["b"]).toBe("blocked");
    const item = h.offer.planFor(recipeOf("bv:one")).items[0];
    expect(item).toMatchObject({ kind: "blocked", needs: ["A"] });
    await h.offer.present({ recipe: recipeOf("bv:one"), open: () => undefined });
    await h.offer.accept();
    expect(h.store.get().packs.status).toMatchObject({ a: "on", b: "on" });
  });

  it("a second click while the packs load does nothing", async () => {
    const h = await started();
    h.offer.present({ recipe: recipeOf("av:one"), open: () => undefined });
    const first = h.offer.accept();
    const second = h.offer.accept();
    await Promise.all([first, second]);
    expect(h.setPackEnabled).toHaveBeenCalledTimes(1);
  });

  it("a cancel while the packs load leaves them on and opens nothing", async () => {
    const h = await started();
    const open = vi.fn();
    h.offer.present({ recipe: recipeOf("av:one"), open });
    const done = h.offer.accept();
    h.offer.cancel();
    await done;
    expect(open).not.toHaveBeenCalled();
    expect(h.store.get().packs.status["a"]).toBe("on");
  });
});

describe("Open without the pack and Cancel", () => {
  it("Open without the pack loads the pipeline with its errors and turns nothing on", async () => {
    const h = await started();
    const recipe = recipeOf("av:one");
    h.offer.present({ recipe, open: () => h.actions.loadDocument({ recipe }) });
    h.offer.openWithout();
    expect(h.store.get().recipe).toBe(recipe);
    expect(h.store.get().issues.map((i) => i.code)).toEqual(["pack-not-enabled"]);
    expect(h.store.get().ui.dialog).toBeNull();
    expect(h.setPackEnabled).not.toHaveBeenCalled();
    expect(await h.stored()).toEqual({});
    expect(h.store.get().packs.enabled).toEqual([]);
  });

  it("Cancel discards the link and changes nothing", async () => {
    const h = await started();
    const before = h.store.get().recipe;
    const open = vi.fn();
    h.offer.present({ recipe: recipeOf("av:one"), open });
    h.offer.cancel();
    expect(open).not.toHaveBeenCalled();
    expect(h.store.get().recipe).toBe(before);
    expect(h.ui.get().pending).toBeNull();
    expect(h.store.get().ui.dialog).toBeNull();
    expect(h.setPackEnabled).not.toHaveBeenCalled();
    expect(await h.stored()).toEqual({});
  });

  it("closing the dialog (Escape, the close button) is a Cancel", async () => {
    const h = await started();
    const open = vi.fn();
    h.offer.present({ recipe: recipeOf("av:one"), open });
    h.actions.closeDialog();
    expect(h.ui.get().pending).toBeNull();
    await h.offer.accept(); // nothing pending: nothing happens
    expect(h.setPackEnabled).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });
});

describe("a build with no packs", () => {
  it("offers nothing and never asks the manager for anything", async () => {
    const h = harness({ packs: [] });
    await h.manager.start();
    expect(h.store.get().packs.index).toBeNull();
    expect(h.offer.planFor(recipeOf("av:one"))).toEqual({ items: [], actionable: [] });
    h.actions.loadDocument({ recipe: recipeOf("av:one") });
    h.offer.offerForCurrent();
    expect(h.store.get().ui.dialog).toBeNull();
    expect(h.setPackEnabled).not.toHaveBeenCalled();
  });
});

describe("an op of a pack that is off, picked from a search", () => {
  it("only asks: no pack is turned on and nothing is added until Turn on", async () => {
    const h = await started();
    const add = vi.fn();
    h.offer.offerForOp("av:one", add);
    expect(h.store.get().ui.dialog).toBe("pack-offer");
    expect(h.offer.planFor(h.ui.get().pending?.recipe as never).actionable).toEqual(["a"]);
    expect(h.setPackEnabled).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
    expect(await h.stored()).toEqual({});
    await h.offer.accept();
    expect(h.setPackEnabled).toHaveBeenCalledWith("a", true);
    expect(add).toHaveBeenCalledTimes(1);
    expect(h.store.get().packs.enabled).toEqual(["a"]);
  });

  it("Not now and Cancel add nothing and enable nothing", async () => {
    const h = await started();
    const add = vi.fn();
    h.offer.offerForOp("av:one", add);
    h.offer.openWithout();
    expect(add).not.toHaveBeenCalled();
    h.offer.offerForOp("av:one", add);
    h.offer.cancel();
    expect(add).not.toHaveBeenCalled();
    expect(h.setPackEnabled).not.toHaveBeenCalled();
    expect(await h.stored()).toEqual({});
  });
});
