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
 * The DOM helpers that the viewers share, exported by `@forge/packs/page`. A module of their own, so that a chunk that
 * needs only the contract (`PAGE_PACK_API`, in the app's entry chunk) does not carry them.
 */
/// <reference lib="dom" />

/** An element with a class and a text, both optional. The text goes in as `textContent`, never as markup. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * A stylesheet for the shadow roots of a viewer, made on the first call and kept. `null` where the browser has no
 * constructable stylesheets (the constructor or `replaceSync` throws): the viewer is then unstyled, and the tokens still
 * apply by inheritance.
 */
export function lazySheet(cssText: string): () => CSSStyleSheet | null {
  let sheet: CSSStyleSheet | null | undefined;
  return () => {
    if (sheet !== undefined) return sheet;
    try {
      sheet = new CSSStyleSheet();
      sheet.replaceSync(cssText);
    } catch {
      sheet = null;
    }
    return sheet;
  };
}

/** "1 row", "12,408 rows". */
export const plural = (n: number, one: string, many: string): string =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
