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
 * The page wiring of pack options and kind tags (WP M1.4): `createPackIndex` and `packView` carry them from the manifests'
 * data, `recipeCatalogue` gives the validator the options of the enabled packs, and a tag in a user unit loads its pack
 * through the bake controller.
 */
import { validateRecipe } from "@forge/recipe";
import type { Recipe } from "@forge/recipe";
import type { Baker, BakerInit } from "@forge/worker";
import { describe, expect, it } from "vitest";
import { fakeTimers } from "../bake/fake-timers.js";
import { createBakeController } from "../bake/controller.js";
import { createBakeUiStore } from "../bake/ui-state.js";
import { createActions, createAppStore } from "../state/actions.js";
import { DEFAULT_LAYOUT } from "../state/layout.js";
import { fakeCatalogue, fakePack } from "./fixtures.js";
import { createPackIndex } from "./model.js";
import { packOptions, packView, recipeCatalogue } from "./view.js";

const mathy = {
  ...fakePack({ id: "mathy", vocab: "mathy-ops" }),
  kinds: [{ name: "sym", label: "Symbolic", viewer: false, paramHelper: false, tag: "sym" }],
  options: [
    {
      key: "mathy.angle",
      label: "Angle",
      type: "choice" as const,
      choices: ["rad", "deg"],
      default: "rad",
    },
    { key: "mathy.complex", label: "Complex", type: "toggle" as const, default: true },
  ],
};

const recipe = (options: Record<string, unknown>): Recipe =>
  ({ forge: 1, options, steps: [{ kind: "op", op: "x:one" }] }) as unknown as Recipe;

function setup() {
  const store = createAppStore({ layout: { ...DEFAULT_LAYOUT }, theme: "system" });
  const actions = createActions(store, false);
  actions.setCatalogue(fakeCatalogue({ x: ["one"] }));
  const setEnabled = (enabled: string[]): void =>
    actions.setPacks({
      enabled,
      index: createPackIndex([mathy], new Set(enabled)),
      coreVersion: store.get().catalogue.status === "ready" ? "core" : null,
    });
  const issues = (options: Record<string, unknown>) =>
    validateRecipe(recipe(options), recipeCatalogue(store.get()), {
      pins: "ignore",
      ...packOptions(store.get()),
    }).issues.map((i) => `${i.code} ${i.path}`);
  return { store, actions, setEnabled, issues };
}

describe("the pack index and the pack view", () => {
  it("createPackIndex carries the options and the tags of every pack, enabled or not", () => {
    const index = createPackIndex([mathy], new Set());
    expect([...(index.options ?? [])]).toEqual([
      ["mathy.angle", "mathy"],
      ["mathy.complex", "mathy"],
    ]);
    expect(index.optionDecls?.[0]).toMatchObject({
      key: "mathy.angle",
      pack: "mathy",
      type: "choice",
    });
    expect([...(index.tags ?? [])]).toEqual([["sym", "mathy"]]);
  });

  it("packView hands the tags to the closure", () => {
    const { store, setEnabled } = setup();
    setEnabled(["mathy"]);
    expect([...(packView(store.get()).tags ?? [])]).toEqual([["sym", "mathy"]]);
  });
});

describe("options through the page's validator", () => {
  it("an enabled pack's declared option validates, and a bad value is bad-option", () => {
    const { setEnabled, issues } = setup();
    setEnabled(["mathy"]);
    expect(issues({ "mathy.angle": "deg", "mathy.complex": false })).toEqual([]);
    expect(issues({ "mathy.angle": "grad" })).toEqual(["bad-option /options/mathy.angle"]);
    expect(issues({ "other.thing": "x" })).toEqual(["unknown-option /options/other.thing"]);
  });

  it("a disabled pack's option is pack-not-enabled, and with no pack on nothing changes", () => {
    const { setEnabled, issues, store } = setup();
    setEnabled([]);
    expect(issues({ "mathy.angle": "deg" })).toEqual(["pack-not-enabled /options/mathy.angle"]);
    expect(recipeCatalogue(store.get())).toBe(
      store.get().catalogue.status === "ready" ? store.get().catalogue.catalogue : undefined,
    );
  });
});

describe("a tagged literal in a user unit loads its pack", () => {
  function harness() {
    const { store, actions, setEnabled } = setup();
    const inits: BakerInit[] = [];
    const baker = {
      hardKill: false,
      init: (init?: BakerInit) => {
        inits.push(init ?? {});
        return Promise.resolve({
          protocol: 2,
          catalogueVersion: "v",
          vocabs: [],
          packs: init?.packs ?? [],
        } as never);
      },
      bake: () => Promise.reject(new Error("not used")),
      step: () => Promise.resolve(),
      continue: () => Promise.resolve(),
      cancel: () => Promise.resolve(),
      dispose: () => Promise.resolve(),
    } as unknown as Baker;
    const controller = createBakeController({
      store,
      actions,
      createBaker: () => baker,
      ui: createBakeUiStore(),
      timers: fakeTimers(),
      warn: () => undefined,
      packs: () => packView(store.get()),
      onPackFailure: () => undefined,
    });
    actions.setSetting("autoBake", false);
    return { controller, actions, setEnabled, inits };
  }

  it("asks for the pack's vocabulary although the unit names none", async () => {
    const { controller, actions, setEnabled, inits } = harness();
    setEnabled(["mathy"]);
    actions.setUserSource('IN: user\n: f ( -- any ) sym"x^2" ;\n');
    await controller.start();
    expect(inits.at(-1)?.vocabs).toContain("mathy-ops");
    expect(inits.at(-1)?.packs).toEqual(["mathy"]);
    await controller.dispose();
  });

  it("does not, when the pack is off or the unit uses no tag", async () => {
    const off = harness();
    off.setEnabled([]);
    off.actions.setUserSource('IN: user\n: f ( -- any ) sym"x^2" ;\n');
    await off.controller.start();
    expect(off.inits.at(-1)?.vocabs ?? []).not.toContain("mathy-ops");
    await off.controller.dispose();
    const plain = harness();
    plain.setEnabled(["mathy"]);
    plain.actions.setUserSource("IN: user\n: f ( -- any ) 1 ;\n");
    await plain.controller.start();
    expect(plain.inits.at(-1)?.vocabs ?? []).not.toContain("mathy-ops");
    await plain.controller.dispose();
  });
});
