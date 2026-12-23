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
 * What a recipe asks of the packs (PACKS.md section 7.4; UI-TOOLKIT.md section 6.5). Pure: the recipe, the page's own
 * `PackIndex`, the build's registry and the pack states go in; a plan of items comes out. Every name, description and
 * capability in a plan comes from the build's registry. The recipe contributes one thing only: which of the build's packs
 * its ops belong to (`packsUsed` maps vocabularies through the index, so an id the build does not know cannot appear)
 * and how many steps use each.
 */
import { packsUsed } from "@forge/recipe";
import type { PackIndex, Recipe, RecipeIssue } from "@forge/recipe";
import type { PackStatus } from "../../state/types.js";
import { capabilitySentences } from "../capabilities.js";
import { requiredClosure } from "../model.js";
import type { PackFacts } from "../model.js";

/** What the offer reads of a pack of the build: the generated `PackInfo`, in the parts it uses. */
export interface OfferPack extends PackFacts {
  readonly name: string;
  readonly description: string;
  /** The pipeline options of the pack, with the labels the manifest gives them. */
  readonly options?: readonly (NonNullable<PackFacts["options"]>[number] & {
    readonly label?: string;
  })[];
}

/**
 * What the offer can do about one pack.
 * - `turn-on`: the pack is off.
 * - `review`: the pack was on, and this build asks for more than was granted.
 * - `retry`: the pack failed to load in this session.
 * - `blocked`: the pack is on, and a pack that it requires is not.
 * - `loading`: the pack is turning on now.
 * - `unavailable`: the build does not have the pack. Nothing can be done.
 */
export type OfferKind = "turn-on" | "review" | "retry" | "blocked" | "loading" | "unavailable";

export interface OfferItem {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly status: PackStatus;
  readonly kind: OfferKind;
  /** How many steps of the recipe use the pack (an `if` test counts as a step). */
  readonly steps: number;
  /** The pipeline options of the pack that the recipe sets: their keys, and their labels from the registry. */
  readonly options: readonly { readonly key: string; readonly label: string }[];
  /** The capability sentences of the fixed table, or none for "No extra capabilities". */
  readonly capabilities: readonly string[];
  /** Names of the other packs that turning this one on turns on (the ones it requires and that are not on). */
  readonly also: readonly string[];
  /** For `blocked`: names of the required packs that are not on. */
  readonly needs: readonly string[];
  /** For `retry`: why the load failed (data from the page's own load, shown as text). */
  readonly failure: string | undefined;
}

export interface OfferPlan {
  readonly items: readonly OfferItem[];
  /** The ids a click on the offer turns on, in order of first use. Empty when nothing can be done. */
  readonly actionable: readonly string[];
}

export interface PlanInput {
  readonly recipe: Recipe;
  /** The build's registry. */
  readonly packs: readonly OfferPack[];
  /** `state.packs.index`: null when the build has no packs. */
  readonly index: PackIndex | null;
  readonly status: Readonly<Record<string, PackStatus>>;
  readonly message: Readonly<Record<string, string>>;
}

function kindOf(status: PackStatus): OfferKind | null {
  switch (status) {
    case "on":
      return null;
    case "off":
      return "turn-on";
    case "needs-review":
      return "review";
    case "failed":
      return "retry";
    case "blocked":
      return "blocked";
    case "loading":
      return "loading";
    case "unavailable":
      return "unavailable";
  }
}

const ACTIONABLE: ReadonlySet<OfferKind> = new Set(["turn-on", "review", "retry", "blocked"]);

/** The packs of the build that the recipe uses and that are not on, in order of first use. */
export function planOffer(input: PlanInput): OfferPlan {
  const { recipe, packs, index, status, message } = input;
  if (index === null || packs.length === 0) return { items: [], actionable: [] };
  const byId = new Map(packs.map((p) => [p.id, p]));
  const nameOf = (id: string): string => byId.get(id)?.name ?? id;
  const items: OfferItem[] = [];
  for (const use of packsUsed(recipe, index)) {
    const pack = byId.get(use.pack);
    if (pack === undefined || use.enabled) continue;
    const state: PackStatus = status[use.pack] ?? "off";
    const kind = kindOf(state);
    if (kind === null) continue;
    const closure = requiredClosure(packs, pack.id).filter((x) => x !== pack.id);
    const keys = use.paths.flatMap((path) =>
      path.startsWith("/options/") ? [path.slice("/options/".length)] : [],
    );
    items.push({
      id: pack.id,
      name: pack.name,
      description: pack.description,
      status: state,
      kind,
      steps: use.paths.length - keys.length,
      options: keys.map((key) => ({
        key,
        label: pack.options?.find((o) => o.key === key)?.label ?? key,
      })),
      capabilities: capabilitySentences(pack.capabilities),
      also: closure.filter((x) => status[x] !== "on").map(nameOf),
      needs: pack.requires.filter((r) => status[r] !== "on").map(nameOf),
      failure: kind === "retry" ? message[pack.id] : undefined,
    });
  }
  return {
    items,
    actionable: items.filter((i) => ACTIONABLE.has(i.kind)).map((i) => i.id),
  };
}

/** The names of the packs the recipe uses, whether they are on or off (the share dialog's pack note). */
export function usedPackNames(
  recipe: Recipe,
  index: PackIndex | null,
  packs: readonly OfferPack[],
): readonly string[] {
  if (index === null) return [];
  const byId = new Map(packs.map((p) => [p.id, p.name]));
  const out: string[] = [];
  for (const use of packsUsed(recipe, index)) {
    const name = byId.get(use.pack);
    if (name !== undefined) out.push(name);
  }
  return out;
}

/**
 * How many steps use an operation that this build cannot name, while the store holds a record of a pack that this build
 * does not have (state `unavailable`). The build knows nothing of that pack's vocabularies, so the steps are `unknown-op`
 * and cannot be tied to the pack: the notice says only that the two may be connected. Zero when no such pack is stored.
 */
export function lostPackSteps(
  issues: readonly RecipeIssue[],
  status: Readonly<Record<string, PackStatus>>,
  packs: readonly OfferPack[],
): number {
  const known = new Set(packs.map((p) => p.id));
  const lost = Object.entries(status).some(([id, s]) => s === "unavailable" && !known.has(id));
  if (!lost) return 0;
  return issues.filter((i) => i.code === "unknown-op" && i.severity === "error").length;
}
