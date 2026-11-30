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

/* The bake controller follows the enabled packs (PACKS.md section 4.7): enable re-inits, disable replaces the baker. */
import type { Baker, BakerInit } from "@forge/worker";
import { describe, expect, it } from "vitest";
import { createPackIndex } from "../packs/model.js";
import { fakeCatalogue, fakePack } from "../packs/fixtures.js";
import { packView } from "../packs/view.js";
import { createActions, createAppStore } from "../state/actions.js";
import { DEFAULT_LAYOUT } from "../state/layout.js";
import { createBakeController } from "./controller.js";
import { fakeTimers } from "./fake-timers.js";
import { createBakeUiStore } from "./ui-state.js";

const a = fakePack({ id: "a" });

function setup(failInit?: (init: BakerInit) => Error | undefined) {
  const store = createAppStore({ layout: { ...DEFAULT_LAYOUT }, theme: "system" });
  const actions = createActions(store, false);
  const bakers: { inits: BakerInit[]; disposed: boolean }[] = [];
  const failures: [string, string][] = [];
  const createBaker = (): Baker => {
    const mine = { inits: [] as BakerInit[], disposed: false };
    bakers.push(mine);
    return {
      hardKill: false,
      init: (init?: BakerInit) => {
        mine.inits.push(init ?? {});
        const error = failInit?.(init ?? {});
        return error === undefined
          ? Promise.resolve({
              protocol: 2,
              catalogueVersion: "v",
              vocabs: [],
              packs: init?.packs ?? [],
            } as never)
          : Promise.reject(error);
      },
      bake: () => Promise.reject(new Error("not used")),
      step: () => Promise.resolve(),
      continue: () => Promise.resolve(),
      cancel: () => Promise.resolve(),
      dispose: () => {
        mine.disposed = true;
        return Promise.resolve();
      },
    } as unknown as Baker;
  };
  const controller = createBakeController({
    store,
    actions,
    createBaker,
    ui: createBakeUiStore(),
    timers: fakeTimers(),
    warn: () => undefined,
    packs: () => packView(store.get()),
    onPackFailure: (pack, message) => failures.push([pack, message]),
  });
  actions.setSetting("autoBake", false);
  actions.setCatalogue(fakeCatalogue({ core: ["x"] }));
  const setEnabled = (enabled: string[]): void =>
    actions.setPacks({ enabled, index: createPackIndex([a], new Set(enabled)) });
  return { controller, bakers, failures, setEnabled };
}

describe("the bake controller and the enabled packs", () => {
  it("sends no packs while none is on", async () => {
    const { controller, bakers } = setup();
    await controller.start();
    expect(bakers[0]?.inits[0]?.packs).toBeUndefined();
    await controller.dispose();
  });

  it("re-inits the same baker with the grown pack list when a pack is turned on", async () => {
    const { controller, bakers, setEnabled } = setup();
    await controller.start();
    setEnabled(["a"]);
    await controller.idle();
    expect(bakers).toHaveLength(1);
    expect(bakers[0]?.inits.at(-1)?.packs).toEqual(["a"]);
    await controller.dispose();
  });

  it("replaces the baker when a pack is turned off, so its kinds do not outlive it", async () => {
    const { controller, bakers, setEnabled } = setup();
    await controller.start();
    setEnabled(["a"]);
    await controller.idle();
    setEnabled([]);
    await controller.idle();
    expect(bakers).toHaveLength(2);
    expect(bakers[0]?.disposed).toBe(true);
    expect(bakers[1]?.disposed).toBe(false);
    expect(bakers[1]?.inits.at(-1)?.packs).toBeUndefined();
    await controller.dispose();
  });

  it("reports an init refusal that names a pack", async () => {
    const refusal = Object.assign(new Error("pack a did not load"), { detail: { pack: "a" } });
    const { controller, failures, setEnabled } = setup((init) =>
      init.packs?.includes("a") === true ? refusal : undefined,
    );
    await controller.start();
    setEnabled(["a"]);
    await controller.idle();
    expect(failures).toEqual([["a", "pack a did not load"]]);
    await controller.dispose();
  });
});
