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
// What a pipeline has to do with the variables of the browser (RECIPES.md Appendix F): which of them a run needs, and
// which vocabularies their values need. Pure.
import type { VariableData } from "@forge/ops/variables";
import { RECALL_OP, RECALL_PARAM, variableUses } from "@forge/recipe";
import type { Recipe } from "@forge/recipe";
import { stepCodes } from "./closure.js";
import type { PackView } from "./closure.js";

/** The ops that put variables in place of the letters of the formula they get. */
const FORMULA_OPS: ReadonlySet<unknown> = new Set(["algebra:fill-in", "algebra:reveal"]);

/** A word of the user's, or a call inside a Relix parameter, that can read a variable by any name. */
const VAR_WORD =
  /\bvar:|\bUSING:[^;]*\bvar\b|\bfl\.var\.|\b(?:fill-in|reveal)\b|\balgebra:define\b/;

/** A word in the code of a `fl:run` step that reads a variable, by any name. */
const CODE_WORD = /(?:^|\s)(?:var:)?(?:rcl|vars|purge|recall)(?=\s|$)|\b(?:fill-in|reveal)\b/;

/** True when a step runs code that can read a variable: in the code itself, or in a word of the user's that it can call. */
function codeReads(recipe: Recipe, userSource: string): boolean {
  const codes = stepCodes(recipe);
  return (
    codes.length > 0 &&
    (VAR_WORD.test(userSource) || codes.some((c) => c === null || CODE_WORD.test(c)))
  );
}

/** True when the names that the pipeline reads cannot all be told from it. */
function readsAnyName(recipe: Recipe, userSource: string): boolean {
  if (codeReads(recipe, userSource)) return true;
  const text = JSON.stringify(recipe.steps);
  if (VAR_WORD.test(userSource) && text.includes('"user:')) return true;
  if (/\bfl\.(var\.|algebra\.(?:fill|reveal))/.test(text)) return true;
  // `var:recall` with a name from a register or a variable, or a formula, whose letters come with the data
  let found = false;
  JSON.parse(text, (_key, node: unknown) => {
    const step = node as { op?: unknown; params?: Record<string, unknown> } | null;
    if (FORMULA_OPS.has(step?.op)) found = true;
    if (step?.op === RECALL_OP && typeof step.params?.[RECALL_PARAM] === "object") found = true;
    return node;
  });
  return found;
}

/** The variables that go to the baker with this pipeline, by name. */
export function variablesFor<V extends VariableData>(
  recipe: Recipe,
  userSource: string,
  all: readonly V[],
): readonly V[] {
  if (all.length === 0) return all;
  if (readsAnyName(recipe, userSource)) return all;
  const names = new Set(
    variableUses(recipe)
      .filter((u) => u.use === "read")
      .map((u) => u.name),
  );
  return names.size === 0 ? [] : all.filter((v) => names.has(v.name));
}

export interface ReadByLink {
  /** The names that whoever opens a link to the pipeline needs, in order of first use. */
  readonly names: readonly string[];
  /** The pipeline can read other names too, which only a run knows. */
  readonly any: boolean;
}

/** What a pipeline reads that it has not stored before: what a link leaves out unless the user includes it. */
export function readByLink(recipe: Recipe, userSource: string): ReadByLink {
  const names = new Set<string>();
  const own = new Set<string>();
  for (const { name, use } of variableUses(recipe)) {
    if (use === "store") own.add(name);
    else if (!own.has(name)) names.add(name);
  }
  return { names: [...names], any: readsAnyName(recipe, userSource) };
}

/** The kinds of the values in a text of `value-text.ts`. In a text value the quotes are escaped, so it matches nothing. */
const KIND = /\["ext","([^"\\]+)"/g;

/**
 * A vocabulary of the pack of each kind among the values, so that the baker loads the pack and can read them. A pack that
 * is off adds nothing: the run then says so.
 */
export function kindVocabs(
  variables: readonly VariableData[],
  packs: PackView | undefined,
): ReadonlySet<string> {
  const out = new Set<string>();
  if (packs?.kinds === undefined) return out;
  for (const { data } of variables) {
    for (const [, kind] of data.matchAll(KIND)) {
      const pack = packs.kinds.get(kind as string);
      if (pack === undefined || !packs.enabled.includes(pack)) continue;
      const vocab = [...packs.vocabs]
        .filter(([, id]) => id === pack)
        .map(([name]) => name)
        .sort()[0];
      if (vocab !== undefined) out.add(vocab);
    }
  }
  return out;
}
