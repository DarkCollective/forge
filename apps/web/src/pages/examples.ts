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
// The Examples page (UI.md section 8.3): the pieces of pages/examples/index.html that are made from the example's own
// sources (its recipe and its two tabs) and not written by hand: the Open in Forge link, the result table and the Relix
// text. Pure apart from the share encoding (async, no I/O). examples.test.ts reads the sources, makes the pieces and
// checks that the page holds exactly them; with FORGE_EXAMPLES_WRITE=1 it writes them into the page.
import { mergeCatalogues } from "@forge/packs";
import type { Catalogue } from "@forge/ops";
import { decodeShare, encodeShare } from "@forge/recipe";
import type { Recipe } from "@forge/recipe";
import { escapeText } from "./html.js";

/** The recipe and the tabs of one example, as committed beside the page. */
export interface ExampleSources {
  readonly recipe: Recipe;
  readonly tabs: readonly { readonly name: string; readonly bytes: Uint8Array }[];
}

/** The table that the recipe bakes to (the JSON text of the baker's table output). */
export interface ExampleTable {
  readonly columns: readonly { readonly name: string }[];
  readonly rows: readonly (readonly unknown[])[];
}

/**
 * The catalogue the app encodes a share link against when the Relix pack is on: the core catalogue merged with the
 * pack's fragment, carrying the core version (PACKS.md decision PK9), as `recipeCatalogue` of the app does.
 */
export function catalogueWithPack(core: Catalogue, fragment: Catalogue): Catalogue {
  return { ...mergeCatalogues(core, [fragment]), version: core.version };
}

/** The share fragment (no leading `#`) that opens the example: the recipe and its tabs, no main input. */
export async function exampleFragment(
  sources: ExampleSources,
  catalogue: Catalogue,
): Promise<string> {
  const result = await encodeShare(
    { recipe: sources.recipe, tabs: sources.tabs.map((t) => ({ name: t.name, bytes: t.bytes })) },
    { catalogue },
  );
  if (!result.ok) throw new Error(`examples: the link cannot be made: ${result.error.message}`);
  return result.fragment;
}

/**
 * Whether a fragment opens the same recipe and the same tabs as the example now has. The bytes of a fragment depend on the
 * compressor, so the fragment is compared by what it says and not byte by byte. Returns the reasons it differs, or [].
 */
export async function fragmentDiffers(
  committed: string,
  sources: ExampleSources,
  catalogue: Catalogue,
): Promise<string[]> {
  const now = await decodeShare(await exampleFragment(sources, catalogue), {
    catalogue,
    pins: "strict",
  });
  const then = await decodeShare(committed, { catalogue, pins: "strict" });
  if (!now.ok) return [`the example's own link does not decode: ${now.error.message}`];
  if (!then.ok) return [`the link on the page does not decode: ${then.error.message}`];
  const out: string[] = [];
  if (JSON.stringify(then.recipe) !== JSON.stringify(now.recipe)) {
    out.push("the recipe in the link is not the recipe of the example (or its pins are stale)");
  }
  const text = (t: ExampleSources["tabs"] | undefined): string =>
    JSON.stringify((t ?? []).map((x) => [x.name, [...x.bytes]]));
  if (text(then.tabs) !== text(now.tabs)) out.push("the tabs in the link are not the tabs");
  if (then.input !== undefined) out.push("the link carries a main input");
  return out;
}

/** The link markup for a fragment. */
export function linkHtml(fragment: string): string {
  return `<a class="button" href="/#${escapeText(fragment)}">Open in Forge</a>`;
}

function cell(value: unknown): string {
  return escapeText(value === null || value === undefined ? "" : String(value));
}

/** A table's markup: the header row and the data rows, with the column names as column headers. */
export function tableHtml(table: ExampleTable, caption: string, indent = ""): string {
  const head = table.columns.map((c) => `<th scope="col">${cell(c.name)}</th>`).join("");
  const rows = table.rows
    .map((r) => `${indent}    <tr>${r.map((v) => `<td>${cell(v)}</td>`).join("")}</tr>`)
    .join("\n");
  return [
    `<table>`,
    `${indent}  <caption>${escapeText(caption)}</caption>`,
    `${indent}  <thead>`,
    `${indent}    <tr>${head}</tr>`,
    `${indent}  </thead>`,
    `${indent}  <tbody>`,
    rows,
    `${indent}  </tbody>`,
    `${indent}</table>`,
  ].join("\n");
}

/** Preformatted text (the Relix text), escaped. */
export function preHtml(text: string): string {
  return `<pre class="code">${escapeText(text)}</pre>`;
}

const open = (name: string): string => `<!--example:${name}-->`;
const close = (name: string): string => `<!--/example:${name}-->`;

/** The markup between the markers of a named region of the page, or null when the page has no such region. */
export function readRegion(html: string, name: string): string | null {
  const a = html.indexOf(open(name));
  const b = html.indexOf(close(name));
  if (a < 0 || b < a) return null;
  return html.slice(a + open(name).length, b);
}

/** The page with the markup between the markers of a named region replaced. Plain slicing: no `$` is interpreted. */
export function writeRegion(html: string, name: string, markup: string): string {
  const a = html.indexOf(open(name));
  const b = html.indexOf(close(name));
  if (a < 0 || b < a) throw new Error(`examples: the page has no region "${name}"`);
  return html.slice(0, a + open(name).length) + markup + html.slice(b);
}
