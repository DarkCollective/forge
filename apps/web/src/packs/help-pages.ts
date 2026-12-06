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
 * The reference pages that packs show in the op help dialog (RELIX.md section 10.2): a pack's page entry may export
 * `helpPages`, a source of pages for each vocabulary it owns. Like text views and importers, the page entry is imported on
 * first use, which here is when help for one of the pack's ops is opened; turning a pack on loads nothing. A source is made
 * once per vocabulary and kept; a page entry or a source that fails is not kept, so the next request tries again.
 */
import type { HelpPageSource, HelpPages, PagePack } from "./page-types.js";

const loaders = new Map<string, () => Promise<PagePack>>();
const sources = new Map<string, Promise<HelpPageSource | null>>();

/** Registers the page entry of a pack for each of its vocabularies. */
export function registerHelpPageSource(
  vocabularies: readonly string[],
  load: () => Promise<PagePack>,
): void {
  for (const v of vocabularies) loaders.set(v, load);
}

export function removeHelpPageSource(vocabularies: readonly string[]): void {
  for (const v of vocabularies) {
    loaders.delete(v);
    sources.delete(v);
  }
}

const vocabOf = (qname: string): string => qname.slice(0, Math.max(qname.indexOf(":"), 0));

/** True when the op's vocabulary is a pack's and may have pages (its page entry has not been read yet, or holds a source). */
export function mayHaveHelpPages(qname: string): boolean {
  return loaders.has(vocabOf(qname));
}

function sourceOf(vocab: string): Promise<HelpPageSource | null> {
  let source = sources.get(vocab);
  if (source === undefined) {
    const load = loaders.get(vocab);
    if (load === undefined) return Promise.resolve(null);
    source = load().then((page) => page.helpPages?.[vocab]?.() ?? null);
    sources.set(vocab, source);
    source.catch(() => sources.delete(vocab));
  }
  return source;
}

/** The pages of an op, or null when its vocabulary has no source. Rejects when the page entry or the text cannot be loaded. */
export async function loadHelpPages(qname: string): Promise<HelpPages | null> {
  const source = await sourceOf(vocabOf(qname));
  return source === null ? null : source.pages(qname);
}

/** Forgets everything. For tests. */
export function resetHelpPages(): void {
  loaders.clear();
  sources.clear();
}
