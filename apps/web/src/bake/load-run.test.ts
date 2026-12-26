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
// A pipeline loaded as a whole (a link, the accepted pack offer) runs at once; edits keep the typing pause. The fake
// clock is never advanced for a load.
import { decodeShare, encodeShare } from "@forge/recipe";
import type { Recipe } from "@forge/recipe";
import type { BakeOptions, Baker, BakeResult } from "@forge/worker";
import { describe, expect, it } from "vitest";
import { createOfferController, createOfferUiStore } from "../packs/offer/controller.js";
import { PACKS, harness, recipeOf } from "../packs/offer/test-harness.js";
import { packView } from "../packs/view.js";
import { createBakeController, syntheticFailure } from "./controller.js";
import { fakeTimers } from "./fake-timers.js";
import { createBakeUiStore } from "./ui-state.js";
import { createUrlSync } from "./url-sync.js";
import type { UrlSyncEnv } from "./url-sync.js";

const utf8 = (s: string) => new TextEncoder().encode(s);
const settle = () => new Promise((r) => setTimeout(r, 0));

interface Run {
  readonly recipe: Recipe;
  readonly input: string;
  readonly trust: BakeOptions["trust"];
}

async function linkTo(recipe: Recipe, input: string): Promise<string> {
  const enc = await encodeShare({ recipe, input: utf8(input) });
  if (!enc.ok) throw new Error(enc.error.message);
  return `#${enc.fragment}`;
}

interface Options {
  readonly autoBake?: boolean;
  /** Holds back the baker's first `init` until it resolves. */
  readonly init?: Promise<void>;
}

async function app(hash: string, options: Options = {}) {
  const h = harness();
  await h.manager.start();
  h.actions.setSetting("autoBake", options.autoBake ?? true);
  const timers = fakeTimers();
  const ui = createBakeUiStore();
  const runs: Run[] = [];
  const baker: Baker = {
    hardKill: false,
    init: async () => {
      await options.init;
      return { vocabs: ["core", "av"], catalogueVersion: "x" } as unknown as Awaited<
        ReturnType<Baker["init"]>
      >;
    },
    bake: async (recipe, input, o): Promise<BakeResult> => {
      runs.push({
        recipe: recipe as Recipe,
        input: new TextDecoder().decode(input),
        trust: o?.trust,
      });
      return syntheticFailure("E_INTERNAL", "fake");
    },
    step: async () => undefined,
    continue: async () => undefined,
    cancel: async () => undefined,
    dispose: async () => undefined,
  };
  const controller = createBakeController({
    store: h.store,
    actions: h.actions,
    createBaker: () => baker,
    packs: () => packView(h.store.get()),
    ui,
    timers,
    warn: () => undefined,
  });
  const offer = createOfferController({
    store: h.store,
    actions: h.actions,
    ui: createOfferUiStore(),
    packs: PACKS.map((p) => ({ ...p, description: `About ${p.id}.` })),
    manager: () => h.manager,
    loaded: () => controller.runLoaded(),
  });
  const listeners = new Set<() => void>();
  const env: UrlSyncEnv & { location: { hash: string } } = {
    location: { hash, pathname: "/", search: "" },
    history: { replaceState: () => undefined },
    addEventListener: (_t, l) => void listeners.add(l),
    removeEventListener: (_t, l) => void listeners.delete(l),
  };
  const sync = createUrlSync({
    store: h.store,
    actions: h.actions,
    env,
    encode: encodeShare,
    decode: decodeShare,
    ui,
    timers: fakeTimers(),
    offer: { present: (o) => offer.present(o), dismiss: () => offer.cancel() },
    onLoaded: () => controller.runLoaded(),
  });
  const idle = async () => {
    await sync.idle();
    await settle();
    await controller.idle();
  };
  return {
    ...h,
    offer,
    controller,
    sync,
    timers,
    runs,
    idle,
    async navigate(next: string) {
      env.location.hash = next;
      for (const l of listeners) l();
      await idle();
    },
    /** The order of the bake feature: URL sync, then the controller. */
    async start() {
      sync.start();
      await controller.start();
      await idle();
    },
  };
}

/** Past every pause: what a second, late run would need. */
async function later(a: Awaited<ReturnType<typeof app>>) {
  a.timers.advance(5000);
  await a.idle();
}

describe("a pipeline loaded as a whole", () => {
  it("runs at once from a link, once, untrusted, with its input", async () => {
    const a = await app("");
    await a.start();
    a.timers.advance(300); // the start-up run of the empty pipeline
    await a.idle();
    a.runs.length = 0;
    await a.navigate(await linkTo(recipeOf("core:a"), "hello"));
    expect(a.runs).toMatchObject([{ input: "hello", trust: "untrusted" }]);
    expect(a.runs[0]?.recipe).toBe(a.store.get().recipe);
    await later(a);
    expect(a.runs).toHaveLength(1);
    await a.controller.dispose();
  });

  it("runs once when the link is there at start-up and the baker is still starting", async () => {
    let started = (): void => undefined;
    const init = new Promise<void>((r) => (started = r));
    const a = await app(await linkTo(recipeOf("core:a"), "hello"), { init });
    a.sync.start();
    const starting = a.controller.start();
    await a.sync.idle();
    await settle();
    expect(a.runs).toHaveLength(0);
    started();
    await starting;
    await a.idle();
    expect(a.runs).toMatchObject([{ input: "hello" }]);
    await later(a);
    expect(a.runs).toHaveLength(1);
    await a.controller.dispose();
  });

  it("keeps the pause for typing and for edits after the load", async () => {
    const a = await app(await linkTo(recipeOf("core:a"), "hello"));
    await a.start();
    expect(a.runs).toHaveLength(1);
    a.actions.setInputBytes(a.store.get().activeInputId, utf8("hello!"));
    await a.idle();
    a.timers.advance(299);
    await a.idle();
    expect(a.runs).toHaveLength(1);
    a.timers.advance(1);
    await a.idle();
    expect(a.runs).toHaveLength(2);
    a.actions.setRecipe(recipeOf("core:a", "core:b"));
    await a.idle();
    a.timers.advance(299);
    await a.idle();
    expect(a.runs).toHaveLength(2);
    a.timers.advance(1);
    await a.idle();
    expect(a.runs).toHaveLength(3);
    await a.controller.dispose();
  });

  it("does not hurry a change that comes before the early run", async () => {
    const a = await app("");
    await a.start();
    await later(a);
    a.runs.length = 0;
    a.actions.loadDocument({ recipe: recipeOf("core:a") });
    a.controller.runLoaded();
    a.actions.setInputBytes(a.store.get().activeInputId, utf8("typed"));
    await a.idle();
    expect(a.runs).toHaveLength(0);
    a.timers.advance(300);
    await a.idle();
    expect(a.runs).toMatchObject([{ input: "typed" }]);
    await a.controller.dispose();
  });

  it("runs nothing with auto-run off, from a link or from the offer", async () => {
    const a = await app(await linkTo(recipeOf("core:a"), "hello"), { autoBake: false });
    await a.start();
    await a.navigate(await linkTo(recipeOf("av:one"), "hello"));
    await a.offer.accept();
    await a.idle();
    expect(a.store.get().recipe.steps).toHaveLength(1);
    await later(a);
    expect(a.runs).toHaveLength(0);
    await a.controller.dispose();
  });

  it("runs at once when the offer is accepted, once, and not before", async () => {
    const a = await app("");
    await a.start();
    await later(a);
    a.runs.length = 0;
    await a.navigate(await linkTo(recipeOf("av:one"), "hello"));
    await later(a);
    expect(a.runs).toHaveLength(0);
    await a.offer.accept();
    await a.idle();
    expect(a.runs).toMatchObject([{ input: "hello", trust: "untrusted" }]);
    await later(a);
    expect(a.runs).toHaveLength(1);
    await a.controller.dispose();
  });

  it("runs at once when the packs of the open pipeline are accepted", async () => {
    const a = await app("");
    await a.start();
    a.actions.loadDocument({ recipe: recipeOf("av:one") });
    await later(a);
    a.runs.length = 0;
    a.offer.offerForCurrent();
    await a.offer.accept();
    await a.idle();
    expect(a.runs).toHaveLength(1);
    await later(a);
    expect(a.runs).toHaveLength(1);
    await a.controller.dispose();
  });

  it("keeps the pause for Open without, and for one op added through the offer", async () => {
    const a = await app("");
    await a.start();
    await later(a);
    a.runs.length = 0;
    await a.navigate(await linkTo(recipeOf("av:one"), "hello"));
    a.offer.openWithout();
    await a.idle();
    expect(a.store.get().bake.status).toBe("queued");
    await later(a);
    expect(a.runs).toHaveLength(0); // the pipeline has errors: it is never run
    a.actions.loadDocument({ recipe: recipeOf("core:a") });
    await later(a);
    a.runs.length = 0;
    a.offer.offerForOp("av:one", () => a.actions.setRecipe(recipeOf("core:a", "av:one")));
    await a.offer.accept();
    await a.idle();
    expect(a.runs).toHaveLength(0);
    a.timers.advance(300);
    await a.idle();
    expect(a.runs).toHaveLength(1);
    await a.controller.dispose();
  });
});
