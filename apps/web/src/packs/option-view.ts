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
 * What the page shows of the pipeline options (MATH.md section 9, "Options in the UI"). Everything comes from the
 * options that a pack's manifest declares: no pack is named here. Pure: the registry is a parameter.
 */
import type { OptionValue, Recipe } from "@forge/recipe";

export interface OptionDecl {
  readonly key: string;
  readonly label: string;
  readonly type: "choice" | "toggle";
  readonly choices?: readonly string[];
  readonly default: string | boolean;
}

/** What is read of a pack of the build (the generated `PackInfo` is a superset). */
export interface OptionPack {
  readonly id: string;
  readonly name: string;
  readonly options: readonly OptionDecl[];
}

/** The enabled packs that declare options, in the order of the registry. */
export function optionPacks<P extends OptionPack>(
  packs: readonly P[],
  enabled: readonly string[],
): readonly P[] {
  return packs.filter((p) => p.options.length > 0 && enabled.includes(p.id));
}

export function optionValue(recipe: Recipe, decl: OptionDecl): OptionValue {
  return recipe.options?.[decl.key] ?? decl.default;
}

/** The keys of the pack's options that are not at their default. */
export function changedKeys(recipe: Recipe, pack: OptionPack): readonly string[] {
  return pack.options.filter((d) => optionValue(recipe, d) !== d.default).map((d) => d.key);
}

/** The accessible name of a pack's options button: "Math", or "Math, 1 option changed". */
export function optionsButtonName(name: string, changed: number): string {
  if (changed === 0) return name;
  return `${name}, ${changed} ${changed === 1 ? "option" : "options"} changed`;
}

export function valueText(value: OptionValue): string {
  if (typeof value === "boolean") return value ? "on" : "off";
  return String(value);
}

/**
 * The options of the pipeline that change what it computes, one text each: "Angle unit: deg" for an option of an
 * enabled pack that is not at its default, and "math.angle: deg" for one whose pack is off or unknown (the pipeline
 * carries it whatever its value).
 */
export function activeOptions(
  recipe: Recipe,
  packs: readonly OptionPack[],
  enabled: readonly string[],
): readonly string[] {
  const decls = new Map(
    optionPacks(packs, enabled).flatMap((p) => p.options.map((d) => [d.key, d])),
  );
  return Object.keys(recipe.options ?? {})
    .sort()
    .flatMap((key) => {
      const value = (recipe.options as Record<string, OptionValue>)[key] as OptionValue;
      const decl = decls.get(key);
      if (decl === undefined) return [`${key}: ${valueText(value)}`];
      return value === decl.default ? [] : [`${decl.label}: ${valueText(value)}`];
    });
}

/** The note of "Promote to word": a word is compiled FL, which cannot carry options. Empty when there are none. */
export function promoteOptionsNote(active: readonly string[]): string {
  if (active.length === 0) return "";
  return `The word does not keep the pipeline's options (${active.join(", ")}). It uses the options of the pipeline that runs it.`;
}
