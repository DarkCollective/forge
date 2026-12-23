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
import { describe, expect, it } from "vitest";
import type { Recipe, RecipeIssue } from "@forge/recipe";
import type { PackStatus } from "../../state/types.js";
import { createPackIndex } from "../model.js";
import { lostPackSteps, planOffer, usedPackNames } from "./plan.js";
import type { OfferPack } from "./plan.js";
import {
  bannerButton,
  bannerLine,
  fallbackLine,
  offerHeading,
  primaryLabel,
  shareNote,
  usesLine,
} from "./wording.js";
import { PACKS, recipeOf } from "./test-harness.js";

// The registry the offer reads: what the generated `PackInfo` has, with names a person reads.
const REGISTRY: readonly OfferPack[] = PACKS.map((p) => ({
  ...p,
  name: `${p.name} pack name`,
  description: `About ${p.id}.`,
}));

function plan(recipe: Recipe, status: Record<string, PackStatus> = {}, message = {}) {
  const full: Record<string, PackStatus> = { a: "off", b: "off", c: "off", ...status };
  const enabled = new Set(Object.keys(full).filter((id) => full[id] === "on"));
  return planOffer({
    recipe,
    packs: REGISTRY,
    index: createPackIndex(REGISTRY, enabled),
    status: full,
    message,
  });
}

describe("planOffer", () => {
  it("lists the packs that the pipeline uses and that are off, in order of first use, with step counts", () => {
    const p = plan(recipeOf("cv:x", "av:one", "cv:y", "core:a"));
    expect(p.items.map((i) => [i.id, i.steps, i.kind])).toEqual([
      ["c", 2, "turn-on"],
      ["a", 1, "turn-on"],
    ]);
    expect(p.actionable).toEqual(["c", "a"]);
  });

  it("takes names, descriptions and capability sentences from the registry", () => {
    const [c] = plan(recipeOf("cv:x")).items;
    expect(c).toMatchObject({
      name: "C pack name",
      description: "About c.",
      capabilities: [
        "decodes and encodes images, audio and video in your browser",
        "plays audio and video that it produces",
      ],
    });
    expect(plan(recipeOf("av:x")).items[0]?.capabilities).toEqual([]);
  });

  it("leaves out packs that are on, and an op that is in no pack of the build", () => {
    expect(plan(recipeOf("av:one"), { a: "on" }).items).toEqual([]);
    expect(plan(recipeOf("zz:one", "core:a")).items).toEqual([]);
  });

  it("names the packs a turn-on brings with it, and the packs a blocked pack waits for", () => {
    const [b] = plan(recipeOf("bv:one")).items;
    expect(b).toMatchObject({ id: "b", kind: "turn-on", also: ["A pack name"] });
    const [blocked] = plan(recipeOf("bv:one"), { b: "blocked" }).items;
    expect(blocked).toMatchObject({ kind: "blocked", needs: ["A pack name"] });
    const [already] = plan(recipeOf("bv:one"), { a: "on" }).items;
    expect(already?.also).toEqual([]);
  });

  it("maps each state to what can be done about it", () => {
    const kinds = (status: PackStatus) => plan(recipeOf("av:one"), { a: status }).items[0]?.kind;
    expect(kinds("off")).toBe("turn-on");
    expect(kinds("needs-review")).toBe("review");
    expect(kinds("failed")).toBe("retry");
    expect(kinds("blocked")).toBe("blocked");
    expect(kinds("loading")).toBe("loading");
    expect(kinds("unavailable")).toBe("unavailable");
    expect(plan(recipeOf("av:one"), { a: "unavailable" }).actionable).toEqual([]);
    expect(plan(recipeOf("av:one"), { a: "loading" }).actionable).toEqual([]);
  });

  it("carries the page's own failure text for a failed pack only", () => {
    const [item] = plan(recipeOf("av:one"), { a: "failed" }, { a: "HTTP 404" }).items;
    expect(item?.failure).toBe("HTTP 404");
    expect(plan(recipeOf("av:one"), {}, { a: "stale" }).items[0]?.failure).toBeUndefined();
  });

  it("is empty with no index (a build with no packs)", () => {
    const empty = planOffer({
      recipe: recipeOf("av:one"),
      packs: [],
      index: null,
      status: {},
      message: {},
    });
    expect(empty).toEqual({ items: [], actionable: [] });
  });
});

describe("the text of the offer comes from the build, never from the pipeline", () => {
  const HOSTILE = "<img src=x onerror=alert(1)>";

  it("a pipeline full of hostile text adds none of it to any sentence", () => {
    const recipe = {
      forge: 1,
      name: HOSTILE,
      description: HOSTILE,
      steps: [
        { kind: "op", op: "av:one", note: HOSTILE },
        { kind: "op", op: `${HOSTILE}:x` },
        { kind: "comment", text: HOSTILE },
      ],
    } as unknown as Recipe;
    const p = plan(recipe);
    const words: string[] = [
      offerHeading(p.items),
      primaryLabel(p.items, true),
      JSON.stringify(p),
      ...p.items.flatMap((i) => [usesLine(i), bannerLine(i), bannerButton(i) ?? ""]),
    ];
    for (const w of words) expect(w).not.toContain("onerror");
    expect(p.items).toHaveLength(1);
  });

  it("an id that the build does not know cannot appear: the ids come from the index", () => {
    const stray = { forge: 1, steps: [{ kind: "op", op: "evil:thing" }] } as unknown as Recipe;
    expect(plan(stray).items).toEqual([]);
    expect(plan(stray).actionable).toEqual([]);
  });

  it("the sentences", () => {
    const items = plan(recipeOf("av:one", "av:two", "cv:x")).items;
    expect(offerHeading(items.slice(0, 1))).toBe("This pipeline needs the A pack name pack");
    expect(offerHeading(items)).toBe("This pipeline needs the A pack name and C pack name packs");
    expect(usesLine(items[0]!)).toBe("It uses 2 steps from the A pack name pack.");
    expect(usesLine(items[1]!)).toBe("It uses 1 step from the C pack name pack.");
    expect(primaryLabel(items.slice(0, 1), true)).toBe("Turn on and open");
    expect(primaryLabel(items, true)).toBe("Turn on A pack name and C pack name and open");
    expect(bannerLine(items[0]!)).toBe("2 steps need the A pack name pack, which is off.");
    expect(bannerButton(items[0]!)).toBe("Turn on the A pack name pack");
    expect(shareNote(["Relix"])).toBe(
      "This pipeline uses the Relix pack. Anyone who opens the link is asked to turn it on.",
    );
    expect(shareNote(["Relix", "Media"])).toBe(
      "This pipeline uses the Relix and Media packs. Anyone who opens the link is asked to turn them on.",
    );
    expect(fallbackLine(["Relix"])).toBe("This link uses the Relix pack, which is turned off.");
  });

  it("each state has a banner line, and a button only when a click can help", () => {
    const line = (s: PackStatus, m = {}) =>
      plan(recipeOf("av:one"), { a: s }, m).items.map((i) => [bannerLine(i), bannerButton(i)])[0];
    expect(line("needs-review")).toEqual([
      "1 step needs the A pack name pack. This version asks for more than you allowed before.",
      "Review and turn on the A pack name pack",
    ]);
    expect(line("failed", { a: "HTTP 404" })).toEqual([
      "1 step needs the A pack name pack, which did not load: HTTP 404.",
      "Try the A pack name pack again",
    ]);
    expect(line("loading")).toEqual(["Turning on the A pack name pack...", null]);
    expect(line("unavailable")).toEqual([
      "1 step needs the A pack name pack, which is not part of this version of Forge.",
      null,
    ]);
    const blocked = plan(recipeOf("bv:one"), { b: "blocked" }).items[0]!;
    expect(bannerLine(blocked)).toContain("needs the A pack name pack, and that is not on");
    expect(bannerButton(blocked)).toBe("Turn on A pack name");
  });
});

describe("usedPackNames (the share dialog's pack note)", () => {
  it("names the packs of the build that the pipeline uses, on or off, in order of use", () => {
    const names = (r: Recipe, on: string[] = []) =>
      usedPackNames(r, createPackIndex(REGISTRY, new Set(on)), REGISTRY);
    expect(names(recipeOf("cv:x", "core:a", "av:y"))).toEqual(["C pack name", "A pack name"]);
    expect(names(recipeOf("cv:x"), ["c"])).toEqual(["C pack name"]);
    expect(names(recipeOf("core:a", "zz:x"))).toEqual([]);
    expect(usedPackNames(recipeOf("cv:x"), null, REGISTRY)).toEqual([]);
  });
});

describe("lostPackSteps (a stored pack that this build lacks)", () => {
  const unknown = (op: string): RecipeIssue => ({
    code: "unknown-op",
    severity: "error",
    path: "/steps/0/op",
    message: `unknown operation '${op}'`,
  });

  it("counts unknown-op errors only while the store holds a record the build cannot match", () => {
    const issues = [
      unknown("g:x"),
      unknown("g:y"),
      { ...unknown("g:z"), severity: "warning" as const },
    ];
    expect(lostPackSteps(issues, { a: "off", ghost: "unavailable" }, REGISTRY)).toBe(2);
    expect(lostPackSteps(issues, { a: "off" }, REGISTRY)).toBe(0);
    expect(lostPackSteps([], { ghost: "unavailable" }, REGISTRY)).toBe(0);
    // `unavailable` for an id that the build has is not a lost pack.
    expect(lostPackSteps(issues, { a: "unavailable" }, REGISTRY)).toBe(0);
  });
});

describe("planOffer and pipeline options", () => {
  const packs = [
    {
      ...REGISTRY[0]!,
      id: "o",
      name: "O pack",
      vocabularies: [{ name: "ov", internal: false }],
      requires: [],
      options: [{ key: "o.unit", label: "Unit", type: "choice" as const, default: "x" }],
    },
  ];
  const planFor = (steps: unknown[]) =>
    planOffer({
      recipe: { forge: 1, options: { "o.unit": "y" }, steps } as unknown as Recipe,
      packs,
      index: createPackIndex(packs, new Set()),
      status: { o: "off" },
      message: {},
    });

  it("counts options apart from steps, and names them by their label", () => {
    const [only] = planFor([]).items;
    expect(only).toMatchObject({ steps: 0, options: [{ key: "o.unit", label: "Unit" }] });
    expect(bannerLine(only!)).toBe('The option "Unit" needs the O pack pack, which is off.');
    expect(usesLine(only!)).toBe('It uses the option "Unit" from the O pack pack.');
    const [both] = planFor([{ kind: "op", op: "ov:x" }]).items;
    expect(both).toMatchObject({ steps: 1 });
    expect(bannerLine(both!)).toBe(
      '1 step and the option "Unit" need the O pack pack, which is off.',
    );
  });
});
