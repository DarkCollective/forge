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
// Pure helpers of the parameter form's Value / Register switch (RECIPES-1.1.md sections 2.4 and 4.12).
// No DOM, no store. A parameter is in Variable mode when its stored value is `{ "ref": name }` or `{ "var": name }`.
import { isReference, isVariableRef, registersInScope, variableUses } from "@forge/recipe";
import type { CatalogueView, Recipe, Reference } from "@forge/recipe";

/** Which half of the switch a stored parameter value is in. */
export type ParamMode = "value" | "variable";

/** A variable that a setting can read: one of the run (a register of the format), or a kept one of the browser. */
export interface VariableChoice {
  readonly name: string;
  readonly kept: boolean;
  /** It feeds a key. */
  readonly secret: boolean;
}

export function modeOf(value: unknown): ParamMode {
  return isReference(value) ? "variable" : "value";
}

/** The name that a stored value refers to, or undefined when it is an ordinary value. */
export function refName(value: unknown): string | undefined {
  return isReference(value) ? ("ref" in value ? value.ref : value.var) : undefined;
}

/** The path of a stored reference (RECIPES.md section 3.4.1), "" for a reference without one or for an ordinary value. */
export function refPathOf(value: unknown): string {
  return isReference(value) ? (value.path ?? "") : "";
}

/** A reference to `name`; an empty path is not written (the normal form omits it). */
export function refWith(name: string, path: string, kept = false): Reference {
  const ref = kept ? { var: name } : { ref: name };
  return path === "" ? ref : { ...ref, path };
}

/** The value of an option of the picker, and back: a kept variable has a mark that no name can have. */
const KEPT = "kept:";
export const optionValue = ({ name, kept }: Pick<VariableChoice, "name" | "kept">): string =>
  kept ? KEPT + name : name;

export function refOfOption(option: string, path: string): Reference {
  return option.startsWith(KEPT)
    ? refWith(option.slice(KEPT.length), path, true)
    : refWith(option, path);
}

/**
 * The variables the picker offers at an op-like node ("/steps/0" or "/steps/2/test"): those of the run that are in scope,
 * then the kept ones, those that the pipeline stores included. One of the run hides a kept one of the same name.
 */
export function variableChoices(
  recipe: Recipe,
  nodePath: string,
  kept: readonly string[],
  catalogue?: CatalogueView,
): readonly VariableChoice[] {
  const own = registersInScope(recipe, nodePath, catalogue).map(
    ({ name, secret }): VariableChoice => ({ name, kept: false, secret }),
  );
  const stored = variableUses(recipe).filter((u) => u.use === "store");
  const names = [...new Set([...kept, ...stored.map((u) => u.name)])].sort();
  return [
    ...own,
    ...names
      .filter((name) => !own.some((c) => c.name === name))
      .map((name): VariableChoice => ({ name, kept: true, secret: false })),
  ];
}

/** What the picker lists: the choices, plus the stored one when it is not among them (so it stays visible). */
export function pickerOptions(
  choices: readonly VariableChoice[],
  current: unknown,
): readonly (VariableChoice & { readonly available: boolean })[] {
  const out = choices.map((c) => ({ ...c, available: true }));
  const name = refName(current);
  const kept = isVariableRef(current);
  if (name !== undefined && !choices.some((c) => c.name === name && c.kept === kept)) {
    out.unshift({ name, kept, secret: false, available: false });
  }
  return out;
}

/** The value written when the user switches to Variable: the nearest of the run, else the first kept one. */
export function firstRef(choices: readonly VariableChoice[]): Reference | undefined {
  const first = choices.filter((c) => !c.kept).at(-1) ?? choices[0];
  return first === undefined ? undefined : refWith(first.name, "", first.kept);
}

/**
 * The value written when the user switches back to Value: the last value they had typed (kept by the
 * form), else `undefined`, which removes the parameter so that the catalogue default applies.
 */
export function valueAfterSwitchBack(last: unknown): unknown {
  return last === undefined || isReference(last) ? undefined : last;
}
