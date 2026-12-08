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
// The examples on disk (UI.md section 8.3): one directory per example under pages/examples/. Node only, and written
// without imports from the rest of the app so that the build config (vite.pages.ts), the unit test and the end-to-end
// specs can all read the same directories. Reading is all this file does: it checks that the files of an example are
// there and well formed, and it fails with a message that names the directory and the file.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** pages/examples/ of this checkout. */
export const EXAMPLES_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "pages",
  "examples",
);

export const SITE_ORIGIN = "https://forge.darkcollective.com";

/** How a tab or the main input is shown on the page: a table (ndjson, csv), an excerpt of text, or a hex dump. */
export type SampleFormat = "ndjson" | "csv" | "text" | "hex";
export const SAMPLE_FORMATS: readonly SampleFormat[] = ["ndjson", "csv", "text", "hex"];
export type ResultView = "table" | "text" | "hex";
export const RESULT_VIEWS: readonly ResultView[] = ["table", "text", "hex"];

/** The main input of an example (the tab "Input 1"), when the recipe reads it. */
export interface InputMeta {
  readonly file: string;
  readonly format: SampleFormat;
  /** Rows (ndjson, csv), lines (text) or bytes (hex) shown; default 6, 8 and 64. */
  readonly limit?: number;
  /** Replaces the generated caption. */
  readonly caption?: string;
}

/** A named input tab of an example. */
export interface TabMeta extends InputMeta {
  readonly name: string;
}

/** example.json. */
export interface ExampleMeta {
  readonly title: string;
  /** One line, shown on the index card and as the lead of the page. */
  readonly summary: string;
  /** The meta description of the page; the summary when absent. */
  readonly description?: string;
  /** Position on the index, smallest first; ties go by slug. */
  readonly order: number;
  /** "Forge" and, when the recipe has Relix steps, "Relix". */
  readonly tags: readonly ("Forge" | "Relix")[];
  readonly input?: InputMeta;
  readonly tabs: readonly TabMeta[];
  readonly result: { readonly view: ResultView; readonly caption: string };
}

/** result.json: what the recipe bakes to, written by the refresh. */
export type ResultFile =
  | {
      readonly kind: "table";
      readonly columns: readonly { readonly name: string }[];
      readonly rows: readonly (readonly unknown[])[];
    }
  | { readonly kind: "bytes"; readonly hex: string; readonly text: string | null };

/** The sections of prose.html, in page order. `inputs` and `relix` are only needed when the example has inputs or Relix. */
export const PROSE_SECTIONS = ["intro", "inputs", "steps", "result", "relix"] as const;
export type ProseSection = (typeof PROSE_SECTIONS)[number];

export interface ExampleFiles {
  readonly slug: string;
  readonly dir: string;
  readonly meta: ExampleMeta;
  readonly recipe: unknown;
  readonly prose: Readonly<Partial<Record<ProseSection, string>>>;
  readonly input: Uint8Array | null;
  readonly tabs: readonly { readonly name: string; readonly bytes: Uint8Array }[];
  /** null until the refresh has written it. */
  readonly result: ResultFile | null;
  /** null for an example without Relix steps, and until the refresh has written it. */
  readonly relixText: string | null;
  /** The generated page, null until the refresh has written it. */
  readonly pageHtml: string | null;
}

/** Every `op` of a recipe, children and lanes included, in document order, with repeats. */
export function opNames(recipe: unknown): string[] {
  const out: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const x of node) walk(x);
    } else if (node !== null && typeof node === "object") {
      const o = node as Record<string, unknown>;
      if (typeof o["op"] === "string") out.push(o["op"]);
      for (const v of Object.values(o)) walk(v);
    }
  };
  walk(recipe);
  return out;
}

/** Whether the recipe has a step of a vocabulary (`relix:project`). */
export function recipeUsesVocab(recipe: unknown, vocab: string): boolean {
  return opNames(recipe).some((qname) => qname.startsWith(`${vocab}:`));
}

/** The number of steps a recipe has, as the cards of the app count them: every step object, lanes included. */
export function countSteps(recipe: unknown): number {
  let n = 0;
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const x of node) walk(x);
    } else if (node !== null && typeof node === "object") {
      const o = node as Record<string, unknown>;
      if (typeof o["kind"] === "string") n++;
      for (const v of Object.values(o)) walk(v);
    }
  };
  walk((recipe as { steps?: unknown } | null)?.steps);
  return n;
}

function fail(slug: string, message: string): never {
  throw new Error(`examples/${slug}: ${message}`);
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return x !== null && typeof x === "object" && !Array.isArray(x);
}

function str(slug: string, where: string, v: unknown): string {
  if (typeof v !== "string" || v.trim() === "") {
    return fail(slug, `example.json: ${where} must be a non-empty string`);
  }
  return v;
}

function inputMeta(slug: string, where: string, v: unknown): InputMeta {
  if (!isRecord(v)) return fail(slug, `example.json: ${where} must be an object`);
  const file = str(slug, `${where}.file`, v["file"]);
  if (!/^[A-Za-z0-9._-]+$/.test(file) || file === "example.json") {
    fail(slug, `example.json: ${where}.file must be a plain file name of the directory`);
  }
  const format = v["format"] as SampleFormat;
  if (!SAMPLE_FORMATS.includes(format)) {
    fail(slug, `example.json: ${where}.format must be one of ${SAMPLE_FORMATS.join(", ")}`);
  }
  const limit = v["limit"];
  if (limit !== undefined && (!Number.isInteger(limit) || (limit as number) < 1)) {
    fail(slug, `example.json: ${where}.limit must be a positive integer`);
  }
  return {
    file,
    format,
    ...(limit === undefined ? {} : { limit: limit as number }),
    ...(v["caption"] === undefined ? {} : { caption: str(slug, `${where}.caption`, v["caption"]) }),
  };
}

/** Checks example.json and returns it typed. */
export function parseMeta(slug: string, value: unknown): ExampleMeta {
  if (!isRecord(value)) return fail(slug, "example.json must be an object");
  const known = new Set([
    "title",
    "summary",
    "description",
    "order",
    "tags",
    "input",
    "tabs",
    "result",
  ]);
  for (const k of Object.keys(value))
    if (!known.has(k)) fail(slug, `example.json: unknown key "${k}"`);
  const title = str(slug, "title", value["title"]);
  const summary = str(slug, "summary", value["summary"]);
  if (summary.includes("\n")) fail(slug, "example.json: summary is one line");
  const order = value["order"];
  if (typeof order !== "number" || !Number.isFinite(order)) {
    return fail(slug, "example.json: order must be a number");
  }
  const tags = value["tags"];
  const okTags =
    Array.isArray(tags) &&
    tags[0] === "Forge" &&
    (tags.length === 1 || (tags.length === 2 && tags[1] === "Relix"));
  if (!okTags) fail(slug, 'example.json: tags must be ["Forge"] or ["Forge", "Relix"]');
  const tabsIn = value["tabs"] ?? [];
  if (!Array.isArray(tabsIn)) return fail(slug, "example.json: tabs must be a list");
  const tabs: TabMeta[] = tabsIn.map((t: unknown, i: number) => ({
    ...inputMeta(slug, `tabs[${i}]`, t),
    name: str(slug, `tabs[${i}].name`, (t as Record<string, unknown>)["name"]),
  }));
  if (new Set(tabs.map((t) => t.name)).size !== tabs.length) {
    fail(slug, "example.json: two tabs have the same name");
  }
  const input = value["input"] === undefined ? undefined : inputMeta(slug, "input", value["input"]);
  if (input === undefined && tabs.length === 0) {
    fail(slug, "example.json: the example has no input and no tabs");
  }
  const result = value["result"];
  if (!isRecord(result) || !RESULT_VIEWS.includes(result["view"] as ResultView)) {
    return fail(slug, `example.json: result.view must be one of ${RESULT_VIEWS.join(", ")}`);
  }
  return {
    title,
    summary,
    ...(value["description"] === undefined
      ? {}
      : { description: str(slug, "description", value["description"]) }),
    order,
    tags: tags as ExampleMeta["tags"],
    ...(input === undefined ? {} : { input }),
    tabs,
    result: {
      view: result["view"] as ResultView,
      caption: str(slug, "result.caption", result["caption"]),
    },
  };
}

/** The sections of prose.html: each starts at a `<!--prose:NAME-->` line. Text before the first marker is an error. */
export function parseProse(slug: string, text: string): Partial<Record<ProseSection, string>> {
  const out: Partial<Record<ProseSection, string>> = {};
  const parts = text.split(/^<!--prose:([a-z]+)-->[ \t]*$/m);
  if ((parts[0] ?? "").trim() !== "") {
    fail(slug, "prose.html: text before the first <!--prose:NAME--> marker");
  }
  for (let i = 1; i < parts.length; i += 2) {
    const name = parts[i] as ProseSection;
    if (!PROSE_SECTIONS.includes(name)) fail(slug, `prose.html: unknown section "${name}"`);
    if (out[name] !== undefined) fail(slug, `prose.html: section "${name}" twice`);
    out[name] = (parts[i + 1] ?? "").trim();
  }
  return out;
}

function readJson(slug: string, dir: string, file: string): unknown {
  try {
    return JSON.parse(readFileSync(join(dir, file), "utf8"));
  } catch (e) {
    return fail(slug, `${file}: ${(e as Error).message}`);
  }
}

function optional(dir: string, file: string): string | null {
  return existsSync(join(dir, file)) ? readFileSync(join(dir, file), "utf8") : null;
}

/** The slugs of the examples (directories with an example.json), in index order. */
export function listExamples(root: string = EXAMPLES_ROOT): string[] {
  const slugs = readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(root, d.name, "example.json")))
    .map((d) => d.name);
  const order = (slug: string): number => {
    const v = readJson(slug, join(root, slug), "example.json");
    return isRecord(v) && typeof v["order"] === "number" ? v["order"] : 0;
  };
  return slugs.sort((a, b) => order(a) - order(b) || (a < b ? -1 : a > b ? 1 : 0));
}

/** Reads one example. Throws, naming the file, when something is missing or malformed. */
export function readExample(slug: string, root: string = EXAMPLES_ROOT): ExampleFiles {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
    fail(slug, "the directory name must be a slug (a-z, 0-9, -)");
  }
  const dir = join(root, slug);
  const meta = parseMeta(slug, readJson(slug, dir, "example.json"));
  const recipe = readJson(slug, dir, "recipe.json");
  const proseText = optional(dir, "prose.html");
  if (proseText === null) return fail(slug, "prose.html is missing");
  const read = (file: string): Uint8Array => {
    if (!existsSync(join(dir, file)))
      return fail(slug, `${file} is missing (example.json names it)`);
    return new Uint8Array(readFileSync(join(dir, file)));
  };
  const resultText = optional(dir, "result.json");
  return {
    slug,
    dir,
    meta,
    recipe,
    prose: parseProse(slug, proseText),
    input: meta.input === undefined ? null : read(meta.input.file),
    tabs: meta.tabs.map((t) => ({ name: t.name, bytes: read(t.file) })),
    result: resultText === null ? null : (JSON.parse(resultText) as ResultFile),
    relixText: optional(dir, "relix.txt"),
    pageHtml: optional(dir, "index.html"),
  };
}

/** The slugs and titles of the examples, for specs that need only the list. */
export function exampleSummaries(
  root: string = EXAMPLES_ROOT,
): { slug: string; title: string; path: string }[] {
  return listExamples(root).map((slug) => ({
    slug,
    title: readExample(slug, root).meta.title,
    path: `/examples/${slug}/`,
  }));
}
