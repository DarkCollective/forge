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
 * A vocabulary that moved from core into a pack keeps its op names, so an old share link or saved pipeline that uses it
 * with the pack off gets the enable offer, not `unknown-op` (PACKS.md sections 1.3 and 7.4). The check uses the pack
 * registry of the real build: `luhn` moved into the `identifiers` pack (PM4a), and `gost28147`, `gost-mac`, `gost3410`, `sm2`
 * and `sm4` into the `national-crypto` pack (PM2), and `enigma`, `typex`, `bombe`, `sigaba`, `lorenz` and `colossus` into the
 * `machines` pack (PM1a), and `elf` into the `binfmt` pack (PM3a).
 */
import { describe, expect, it } from "vitest";
import { fakeCatalogue } from "../fixtures.js";
import { createPackIndex } from "../model.js";
import { PACKS as BUILD_PACKS } from "../registry.generated.js";
import { planOffer } from "./plan.js";
import { recipeOf } from "./test-harness.js";
import { checkRecipeForOpen } from "./validate.js";

const core = fakeCatalogue({ core: ["a"] });
const link = recipeOf("luhn:validate", "luhn:check-digit");

describe("luhn moved into the identifiers pack", () => {
  it("the real registry owns the luhn vocabulary", () => {
    const pack = BUILD_PACKS.find((p) => p.id === "identifiers");
    expect(pack?.vocabularies.map((v) => v.name)).toContain("luhn");
  });

  it("with the pack off an old pipeline opens with pack-not-enabled, not unknown-op", () => {
    const index = createPackIndex(BUILD_PACKS, new Set());
    const r = checkRecipeForOpen(link, core, index);
    expect(r).toMatchObject({ ok: true, needsPacks: true });
    if (r.ok) {
      expect(r.issues.map((i) => i.code)).toEqual(["pack-not-enabled", "pack-not-enabled"]);
    }
  });

  it("the offer names the identifiers pack and nothing else", () => {
    const plan = planOffer({
      recipe: link,
      packs: BUILD_PACKS.map((p) => ({ ...p, name: p.id, description: "" })),
      index: createPackIndex(BUILD_PACKS, new Set()),
      status: {},
      message: {},
    });
    expect(plan.items.map((i) => [i.id, i.steps])).toEqual([["identifiers", 2]]);
  });

  it("with the pack on there is nothing to wait for", () => {
    const index = createPackIndex(BUILD_PACKS, new Set(["identifiers"]));
    const merged = fakeCatalogue({ core: ["a"], luhn: ["validate", "check-digit"] });
    expect(checkRecipeForOpen(link, merged, index)).toMatchObject({ ok: true, needsPacks: false });
  });
});

const MOVED = [
  "gost28147:encrypt",
  "gost-mac:sign",
  "gost3410:verify",
  "sm2:decrypt",
  "sm4:encrypt",
] as const;
const nationalLink = recipeOf(...MOVED);

describe("gost28147, gost-mac, gost3410, sm2 and sm4 moved into the national-crypto pack", () => {
  it("the real registry owns the five vocabularies", () => {
    const pack = BUILD_PACKS.find((p) => p.id === "national-crypto");
    expect(pack?.vocabularies.map((v) => v.name)).toEqual(
      expect.arrayContaining(["gost28147", "gost-mac", "gost3410", "sm2", "sm4"]),
    );
  });

  it("with the pack off an old pipeline opens with pack-not-enabled, not unknown-op", () => {
    const index = createPackIndex(BUILD_PACKS, new Set());
    const r = checkRecipeForOpen(nationalLink, core, index);
    expect(r).toMatchObject({ ok: true, needsPacks: true });
    if (r.ok) expect(r.issues.map((i) => i.code)).toEqual(MOVED.map(() => "pack-not-enabled"));
  });

  it("the offer names the national-crypto pack and nothing else", () => {
    const plan = planOffer({
      recipe: nationalLink,
      packs: BUILD_PACKS.map((p) => ({ ...p, name: p.id, description: "" })),
      index: createPackIndex(BUILD_PACKS, new Set()),
      status: {},
      message: {},
    });
    expect(plan.items.map((i) => [i.id, i.steps])).toEqual([["national-crypto", 5]]);
  });

  it("with the pack on there is nothing to wait for", () => {
    const index = createPackIndex(BUILD_PACKS, new Set(["national-crypto"]));
    const merged = fakeCatalogue({
      core: ["a"],
      gost28147: ["encrypt"],
      "gost-mac": ["sign"],
      gost3410: ["verify"],
      sm2: ["decrypt"],
      sm4: ["encrypt"],
    });
    expect(checkRecipeForOpen(nationalLink, merged, index)).toMatchObject({
      ok: true,
      needsPacks: false,
    });
  });
});

const MACHINE_OPS = [
  "enigma:encrypt",
  "typex:encrypt",
  "bombe:search",
  "sigaba:crypt",
  "lorenz:decrypt",
  "colossus:count",
] as const;
const machinesLink = recipeOf(...MACHINE_OPS);

describe("enigma, typex, bombe, sigaba, lorenz and colossus moved into the machines pack", () => {
  it("the real registry owns the six vocabularies", () => {
    const pack = BUILD_PACKS.find((p) => p.id === "machines");
    expect(pack?.vocabularies.map((v) => v.name)).toEqual(
      expect.arrayContaining(["enigma", "typex", "bombe", "sigaba", "lorenz", "colossus"]),
    );
  });

  it("with the pack off an old pipeline opens with pack-not-enabled, not unknown-op", () => {
    const index = createPackIndex(BUILD_PACKS, new Set());
    const r = checkRecipeForOpen(machinesLink, core, index);
    expect(r).toMatchObject({ ok: true, needsPacks: true });
    if (r.ok)
      expect(r.issues.map((i) => i.code)).toEqual(MACHINE_OPS.map(() => "pack-not-enabled"));
  });

  it("the offer names the machines pack and nothing else", () => {
    const plan = planOffer({
      recipe: machinesLink,
      packs: BUILD_PACKS.map((p) => ({ ...p, name: p.id, description: "" })),
      index: createPackIndex(BUILD_PACKS, new Set()),
      status: {},
      message: {},
    });
    expect(plan.items.map((i) => [i.id, i.steps])).toEqual([["machines", 6]]);
  });

  it("with the pack on there is nothing to wait for", () => {
    const index = createPackIndex(BUILD_PACKS, new Set(["machines"]));
    const merged = fakeCatalogue({
      core: ["a"],
      enigma: ["encrypt"],
      typex: ["encrypt"],
      bombe: ["search"],
      sigaba: ["crypt"],
      lorenz: ["decrypt"],
      colossus: ["count"],
    });
    expect(checkRecipeForOpen(machinesLink, merged, index)).toMatchObject({
      ok: true,
      needsPacks: false,
    });
  });
});

const binfmtLink = recipeOf("elf:info");

describe("elf moved into the binfmt pack", () => {
  it("the real registry owns the elf vocabulary", () => {
    const pack = BUILD_PACKS.find((p) => p.id === "binfmt");
    expect(pack?.vocabularies.map((v) => v.name)).toContain("elf");
  });

  it("with the pack off an old pipeline opens with pack-not-enabled, not unknown-op", () => {
    const index = createPackIndex(BUILD_PACKS, new Set());
    const r = checkRecipeForOpen(binfmtLink, core, index);
    expect(r).toMatchObject({ ok: true, needsPacks: true });
    if (r.ok) expect(r.issues.map((i) => i.code)).toEqual(["pack-not-enabled"]);
  });

  it("the offer names the binfmt pack and nothing else", () => {
    const plan = planOffer({
      recipe: binfmtLink,
      packs: BUILD_PACKS.map((p) => ({ ...p, name: p.id, description: "" })),
      index: createPackIndex(BUILD_PACKS, new Set()),
      status: {},
      message: {},
    });
    expect(plan.items.map((i) => [i.id, i.steps])).toEqual([["binfmt", 1]]);
  });

  it("with the pack on there is nothing to wait for", () => {
    const index = createPackIndex(BUILD_PACKS, new Set(["binfmt"]));
    const merged = fakeCatalogue({ core: ["a"], elf: ["info"] });
    expect(checkRecipeForOpen(binfmtLink, merged, index)).toMatchObject({
      ok: true,
      needsPacks: false,
    });
  });
});
