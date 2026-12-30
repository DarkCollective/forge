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
 * Closure loading (PACKS.md section 4.4): which vocabularies the baker must have loaded for a recipe. The page sends the
 * set `S`; the loader adds the transitive dependencies of `S` and the vocabulary `recipe`. Pure: no baker, no store.
 */
import { CATALOGUE_WIDE_VOCABS, sourceTags, sourceVocabs } from "@forge/ops";
import type { Catalogue } from "@forge/ops";
import { opVocabs } from "@forge/recipe";
import type { Recipe } from "@forge/recipe";
import type { VariableData } from "@forge/ops/variables";
import { kindVocabs } from "./variables.js";

/** What the page knows about the enabled packs: the vocabulary-to-pack map of `PackIndex` (PACKS.md section 5.3). */
export interface PackView {
  /** Every non-internal vocabulary of every pack in this build, mapped to its pack id. */
  readonly vocabs: ReadonlyMap<string, string>;
  /** The enabled pack ids, closed under `requires`. */
  readonly enabled: readonly string[];
  /**
   * Tagged-literal tag -> id of the pack whose kind has it (`kinds[].tag` of the manifests, PACKS.md section 4.4). Absent: no
   * pack declares a tag.
   */
  readonly tags?: ReadonlyMap<string, string>;
  /** Kind of value -> id of the pack that has it, for the values of variables. */
  readonly kinds?: ReadonlyMap<string, string>;
}

export interface ClosureInput {
  readonly recipe: Recipe;
  readonly userSource: string;
  /** The page's catalogue, or null before it is ready. */
  readonly catalogue: Catalogue | null;
  readonly packs?: PackView;
  /** The variables that go with the pipeline. */
  readonly variables?: readonly VariableData[];
  /** Leave out the vocabularies the user unit names (used when the unit failed to compile and is dropped). */
  readonly withoutSource?: boolean;
}

/**
 * The vocabulary of each conversion op of any enabled pack that owns a vocabulary in `base` (RECIPES-1.2.md section 6.9).
 * A recipe whose only Relix words sit in one vocabulary of a pack still needs the conversion word that the compiler
 * inserts, and that word may live in another vocabulary of the same pack.
 */
export function conversionVocabs(
  catalogue: Catalogue | null,
  base: ReadonlySet<string>,
  packs: PackView | undefined,
): ReadonlySet<string> {
  const out = new Set<string>();
  if (catalogue === null || packs === undefined) return out;
  const touched = new Set<string>();
  for (const v of base) {
    const pack = packs.vocabs.get(v);
    if (pack !== undefined) touched.add(pack);
  }
  if (touched.size === 0) return out;
  for (const conversion of catalogue.conversions ?? []) {
    const vocab = conversion.op.slice(0, conversion.op.indexOf(":"));
    const pack = packs.vocabs.get(vocab);
    if (pack !== undefined && touched.has(pack)) out.add(vocab);
  }
  return out;
}

/**
 * The vocabulary that stands for the pack of each tagged-literal tag that the user unit uses (PACKS.md section 4.4). A literal
 * such as `sym"x^2"` names no vocabulary, so `sourceVocabs` does not find the pack that owns the tag; the loader loads a pack
 * when one of its vocabularies is asked for, so the first public vocabulary of the owning pack (in name order) is added. A tag
 * that no enabled pack owns adds nothing: the compiler then reports the unknown tag.
 */
export function tagVocabs(source: string, packs: PackView | undefined): ReadonlySet<string> {
  const out = new Set<string>();
  if (packs?.tags === undefined || packs.tags.size === 0) return out;
  for (const tag of sourceTags(source, new Set(packs.tags.keys()))) {
    const pack = packs.tags.get(tag);
    if (pack === undefined || !packs.enabled.includes(pack)) continue;
    const owned = [...packs.vocabs].filter(([, id]) => id === pack).map(([name]) => name);
    const first = owned.sort()[0];
    if (first !== undefined) out.add(first);
  }
  return out;
}

/** Matches the head of an `fl.<vocab>.<word>(` call in the text of a `relix-expr` parameter (RELIX.md section 6.2). */
const FL_CALL = /\bfl\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_.-]*\(/g;

/**
 * The vocabularies that `fl.<vocab>.<word>(` calls name in the parameters of a recipe's steps (RELIX.md section 7, rule 3). A
 * Relix step calls FL by name inside a parameter of kind `relix-expr`, which `opVocabs` cannot see, so the baker would not have
 * the vocabulary loaded. Only parameters the catalogue declares as `relix-expr` are read, the lanes of slot steps and any other
 * nesting included. The call spells `-` of a vocabulary name as `_`, so the name is matched against the catalogue's own list;
 * a name the catalogue does not know is left out (the engine reports the unknown function).
 */
export function flCallVocabs(recipe: Recipe, catalogue: Catalogue | null): ReadonlySet<string> {
  const out = new Set<string>();
  if (catalogue === null) return out;
  const byFlat = new Map<string, string>();
  for (const v of catalogue.vocabs) byFlat.set(v.replace(/-/g, "_").toLowerCase(), v);
  const exprParams = new Map<string, string[]>();
  for (const op of catalogue.ops) {
    const names = op.params.filter((p) => p.kind === "relix-expr").map((p) => p.name);
    if (names.length === 0) continue;
    exprParams.set(op.qname, names);
    for (const alias of op.aliases) exprParams.set(`${op.vocab}:${alias}`, names);
  }
  if (exprParams.size === 0) return out;
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return void node.forEach(walk);
    if (typeof node !== "object" || node === null) return;
    const rec = node as Record<string, unknown>;
    const names = rec["kind"] === "op" ? exprParams.get(String(rec["op"])) : undefined;
    const params = rec["params"];
    if (names !== undefined && typeof params === "object" && params !== null) {
      for (const n of names) {
        const text = (params as Record<string, unknown>)[n];
        if (typeof text !== "string") continue;
        for (const m of text.matchAll(FL_CALL)) {
          const vocab = byFlat.get((m[1] as string).replace(/-/g, "_").toLowerCase());
          if (vocab !== undefined) out.add(vocab);
        }
      }
    }
    for (const v of Object.values(rec)) walk(v);
  };
  walk(recipe);
  return out;
}

/** True when the set holds a vocabulary that searches the catalogue (`CATALOGUE_WIDE_VOCABS`, decision PK8). */
export function needsAllOfCore(vocabs: ReadonlySet<string>): boolean {
  return CATALOGUE_WIDE_VOCABS.some((v) => vocabs.has(v));
}

/**
 * The set `S` of PACKS.md section 4.4: `opVocabs(recipe)`, `sourceVocabs(userSource)` and `conversionVocabs`, and
 * every vocabulary of core when `S0` holds a catalogue-wide one. Returns `"all"` when that means the whole
 * catalogue (no packs are on), else the sorted names. A recipe vocabulary that the page's catalogue does not know
 * is left out: the validator reports it and the recipe is not baked.
 */
export function neededVocabs(input: ClosureInput): readonly string[] | "all" {
  const known = input.catalogue === null ? null : new Set(input.catalogue.vocabs);
  const s0 = new Set<string>();
  // `user` is the user unit's own vocabulary (RECIPES.md section 2.4): it is loaded as a unit, never as a bundled vocabulary.
  for (const v of opVocabs(input.recipe)) {
    if (v !== "user" && (known === null || known.has(v))) s0.add(v);
  }
  if (input.withoutSource !== true) {
    const tags = input.packs?.tags === undefined ? undefined : new Set(input.packs.tags.keys());
    for (const v of sourceVocabs(input.userSource, tags)) s0.add(v);
    for (const v of tagVocabs(input.userSource, input.packs)) s0.add(v);
  }
  for (const v of conversionVocabs(input.catalogue, s0, input.packs)) s0.add(v);
  for (const v of flCallVocabs(input.recipe, input.catalogue)) s0.add(v);
  for (const v of kindVocabs(input.variables ?? [], input.packs)) s0.add(v);
  if (needsAllOfCore(s0)) {
    const packVocabs = input.packs?.vocabs;
    if (input.catalogue === null || packVocabs === undefined || packVocabs.size === 0) return "all";
    for (const v of input.catalogue.vocabs) if (!packVocabs.has(v)) s0.add(v);
  }
  return [...s0].sort();
}

/** What the baker has loaded: `all` after an init for the whole catalogue, else `vocabs` (`InitInfo.vocabs`, dependencies included). */
export interface LoadedSet {
  readonly all: boolean;
  readonly vocabs: ReadonlySet<string>;
}

/** True when a baker with `loaded` can bake a recipe that needs `needed`, with no re-init. */
export function isCovered(needed: readonly string[] | "all", loaded: LoadedSet): boolean {
  if (loaded.all) return true;
  return needed !== "all" && needed.every((v) => loaded.vocabs.has(v));
}

/** The request that grows `loaded` to cover `needed`: grow-only, so what is loaded stays loaded. */
export function grownRequest(
  needed: readonly string[] | "all",
  loaded: LoadedSet | null,
): readonly string[] | "all" {
  if (needed === "all") return "all";
  if (loaded === null) return needed;
  return [...new Set([...loaded.vocabs, ...needed])].sort();
}
