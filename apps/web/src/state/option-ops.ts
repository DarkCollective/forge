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
// The pipeline's `options` object (RECIPES.md section 3.1, v1.4), edited in its canonical form: an option at its
// declared default is left out, an empty object is left out, the keys are sorted and `options` comes before `steps`.
// Pure: no store, no registry, no DOM. A function that changes nothing returns the recipe it was given.
import type { OptionValue, Recipe } from "@forge/recipe";

function withOptions(recipe: Recipe, options: Readonly<Record<string, OptionValue>>): Recipe {
  const { options: _old, steps, ...rest } = recipe;
  void _old;
  const keys = Object.keys(options).sort();
  return {
    ...rest,
    ...(keys.length === 0
      ? {}
      : { options: Object.fromEntries(keys.map((k) => [k, options[k] as OptionValue])) }),
    steps,
  } as Recipe;
}

/**
 * Set `key` to `value`. `fallback` is the declared default (undefined for a key that nothing declares): setting it
 * removes the key. Setting the value the pipeline already has changes nothing.
 */
export function setRecipeOption(
  recipe: Recipe,
  key: string,
  value: OptionValue,
  fallback: OptionValue | undefined,
): Recipe {
  const options = recipe.options ?? {};
  const current = Object.hasOwn(options, key) ? options[key] : fallback;
  if (current === value) return recipe;
  if (value === fallback) return removeRecipeOptions(recipe, [key]);
  return withOptions(recipe, { ...options, [key]: value });
}

/** Take the named keys out of `options`, all at once. */
export function removeRecipeOptions(recipe: Recipe, keys: readonly string[]): Recipe {
  const options = recipe.options;
  if (options === undefined || !keys.some((k) => Object.hasOwn(options, k))) return recipe;
  const kept = Object.entries(options).filter(([k]) => !keys.includes(k));
  return withOptions(recipe, Object.fromEntries(kept));
}
