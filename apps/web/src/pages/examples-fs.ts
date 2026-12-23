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
  /** "Forge" and the name of each pack the pipeline needs, in id order (`["Forge", "Relix"]`). Derived and checked. */
  readonly tags: readonly string[];
  readonly input?: InputMeta;
  readonly tabs: readonly TabMeta[];
  readonly result: { readonly view: ResultView; readonly caption: string };
}

/** result.json: what the recipe runs to, written by the refresh. */
export type ResultFile =
  | {
      readonly kind: "table";
      readonly columns: readonly { readonly name: string }[];
      readonly rows: readonly (readonly unknown[])[];
    }
  | { readonly kind: "bytes"; readonly hex: string; readonly text: string | null }
  /**
   * A value that is not a table, text or bytes: a record, a list, or one nested in another. `text` is what the app gives for
   * it (`outputText` of `io/output-model.ts`: the text of Copy and Download), and the view is `text`.
   */
  | { readonly kind: "value"; readonly text: string };

/** The sections of prose.html, in page order. `inputs` and `relix` are only needed when the example has inputs or Relix. */
export const PROSE_SECTIONS = ["intro", "inputs", "steps", "result", "relix"] as const;
export type ProseSection = (typeof PROSE_SECTIONS)[number];

export interface ExampleFiles {
  readonly slug: string;
  /** The id of the pack the example lives in (`packs/<id>/examples/<slug>/`), or null for a core example. */
  readonly pack: string | null;
  /** The directory of the files the author writes. */
  readonly dir: string;
  /** The directory of the generated files (result.json, relix.txt, index.html): `dir` for a core example. */
  readonly outDir: string;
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

/**
 * Every operation of a recipe, children and lanes included, in document order, with repeats: the `op` of each op step, and
 * the `op` of the test of an `if` (an op test, `kind: "op"`). The walk follows the step structure of RECIPES-1.2.md, so a
 * parameter that happens to be called `op` is never taken for an operation: `params` holds only plain values, encoded
 * values and register references, never steps or lanes, and it is not read.
 */
export function opNames(recipe: unknown): string[] {
  const out: string[] = [];
  const list = (steps: unknown): void => {
    if (!Array.isArray(steps)) return;
    for (const step of steps) {
      if (!isRecord(step)) continue;
      const kind = step["kind"];
      for (const [key, value] of Object.entries(step)) {
        if (kind === "op") {
          if (key === "op" && typeof value === "string") out.push(value);
          else if (isSlot(key) && isRecord(value)) list(value["steps"]);
        } else if (kind === "if") {
          if (key === "test" && isRecord(value) && value["kind"] === "op") {
            if (typeof value["op"] === "string") out.push(value["op"]);
          } else if (key === "then" || key === "else") list(value);
        } else if (
          key === "steps" &&
          (kind === "fork" || kind === "subsection" || kind === "repeat" || kind === "register")
        ) {
          list(value);
        }
      }
    }
  };
  list(isRecord(recipe) ? recipe["steps"] : undefined);
  return out;
}

/** Whether a key of an op step names one of its lanes (`SLOT_NAMES`). */
function isSlot(key: string): boolean {
  return (SLOT_NAMES as readonly string[]).includes(key);
}

/**
 * The operations that the text of a recipe calls as `fl.<vocab>.<name>` (inside a Relix expression), in order, with repeats.
 * An underscore in the call is a hyphen in the name (RELIX.md section 6.2): `fl.datetime.from_unix` is `datetime:from-unix`.
 */
export function flCalls(recipe: unknown): string[] {
  const texts: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === "string") texts.push(node);
    else if (Array.isArray(node)) for (const x of node) walk(x);
    else if (node !== null && typeof node === "object")
      for (const v of Object.values(node)) walk(v);
  };
  walk((recipe as { steps?: unknown } | null)?.steps);
  const out: string[] = [];
  for (const t of texts) {
    for (const m of t.matchAll(/\bfl\.([a-z0-9_-]+)\.([a-z0-9_-]+)/g)) {
      out.push(`${(m[1] as string).replaceAll("_", "-")}:${(m[2] as string).replaceAll("_", "-")}`);
    }
  }
  return out;
}

/** Whether the recipe has a step of a vocabulary (`relix:project`). */
export function recipeUsesVocab(recipe: unknown, vocab: string): boolean {
  return opNames(recipe).some((qname) => qname.startsWith(`${vocab}:`));
}

/** The slots of an op that can hold a lane (`SLOT_NAMES` of @forge/recipe). */
const SLOT_NAMES = ["left", "right", "base", "step"] as const;

/**
 * The steps of a recipe as the app draws them, one card each, in document order: every step of a list, and the steps in the
 * lists below it: `steps` of a fork, subsection, repeat or register, `then` and `else` of an `if`, and the lanes of an op
 * (`left`, `right`, `base`, `step`). The test of an `if` is not a step: the app draws it inside the card of the `if`. This is
 * `childLists` of `state/recipe-ops.ts`, written again because this file takes nothing from the app (examples.test.ts checks
 * that the two agree).
 */
export function flatSteps(recipe: unknown): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const list = (steps: unknown): void => {
    if (!Array.isArray(steps)) return;
    for (const step of steps) {
      if (step === null || typeof step !== "object") continue;
      const s = step as Record<string, unknown>;
      out.push(s);
      switch (s["kind"]) {
        case "op":
          for (const slot of SLOT_NAMES) {
            const lane = s[slot];
            if (lane !== null && typeof lane === "object")
              list((lane as { steps?: unknown }).steps);
          }
          break;
        case "fork":
        case "subsection":
        case "repeat":
        case "register":
          list(s["steps"]);
          break;
        case "if":
          list(s["then"]);
          list(s["else"]);
          break;
      }
    }
  };
  list((recipe as { steps?: unknown } | null)?.steps);
  return out;
}

/** The number of steps a recipe has, as the cards of the app count them (see `flatSteps`). */
export function countSteps(recipe: unknown): number {
  return flatSteps(recipe).length;
}

/** Where a message comes from: `examples/<slug>` and `example.json`, or `guides/<slug>` and `guide.json`. */
export interface Scope {
  readonly dir: string;
  readonly file: string;
}

function fail(slug: string, message: string, scope: Scope = EXAMPLE_SCOPE): never {
  throw new Error(`${scope.dir}/${slug}: ${message}`);
}

const EXAMPLE_SCOPE: Scope = { dir: "examples", file: "example.json" };
export const GUIDE_SCOPE: Scope = { dir: "guides", file: "guide.json" };

export function isRecord(x: unknown): x is Record<string, unknown> {
  return x !== null && typeof x === "object" && !Array.isArray(x);
}

/** A non-empty string of a JSON file. */
export function str(slug: string, where: string, v: unknown, scope: Scope = EXAMPLE_SCOPE): string {
  if (typeof v !== "string" || v.trim() === "") {
    return fail(slug, `${scope.file}: ${where} must be a non-empty string`, scope);
  }
  return v;
}

/** An input or a tab of example.json or guide.json: `{ file, format, limit?, caption? }`. */
export function inputMeta(
  slug: string,
  where: string,
  v: unknown,
  scope: Scope = EXAMPLE_SCOPE,
): InputMeta {
  if (!isRecord(v)) return fail(slug, `${scope.file}: ${where} must be an object`, scope);
  const file = str(slug, `${where}.file`, v["file"], scope);
  if (!/^[A-Za-z0-9._-]+$/.test(file) || file === scope.file) {
    fail(slug, `${scope.file}: ${where}.file must be a plain file name of the directory`, scope);
  }
  const format = v["format"] as SampleFormat;
  if (!SAMPLE_FORMATS.includes(format)) {
    fail(slug, `${scope.file}: ${where}.format must be one of ${SAMPLE_FORMATS.join(", ")}`, scope);
  }
  const limit = v["limit"];
  if (limit !== undefined && (!Number.isInteger(limit) || (limit as number) < 1)) {
    fail(slug, `${scope.file}: ${where}.limit must be a positive integer`, scope);
  }
  return {
    file,
    format,
    ...(limit === undefined ? {} : { limit: limit as number }),
    ...(v["caption"] === undefined
      ? {}
      : { caption: str(slug, `${where}.caption`, v["caption"], scope) }),
  };
}

/** The tabs of example.json or guide.json: a list of `{ name, file, format, ... }` with distinct names. */
export function tabsMeta(slug: string, value: unknown, scope: Scope = EXAMPLE_SCOPE): TabMeta[] {
  const tabsIn = value ?? [];
  if (!Array.isArray(tabsIn)) return fail(slug, `${scope.file}: tabs must be a list`, scope);
  const tabs: TabMeta[] = tabsIn.map((t: unknown, i: number) => ({
    ...inputMeta(slug, `tabs[${i}]`, t, scope),
    name: str(slug, `tabs[${i}].name`, (t as Record<string, unknown>)["name"], scope),
  }));
  if (new Set(tabs.map((t) => t.name)).size !== tabs.length) {
    fail(slug, `${scope.file}: two tabs have the same name`, scope);
  }
  return tabs;
}

/** `result: { view, caption }` of example.json or guide.json. */
export function resultMeta(
  slug: string,
  result: unknown,
  scope: Scope = EXAMPLE_SCOPE,
): { view: ResultView; caption: string } {
  if (!isRecord(result) || !RESULT_VIEWS.includes(result["view"] as ResultView)) {
    return fail(
      slug,
      `${scope.file}: result.view must be one of ${RESULT_VIEWS.join(", ")}`,
      scope,
    );
  }
  return {
    view: result["view"] as ResultView,
    caption: str(slug, "result.caption", result["caption"], scope),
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
    tags.every((t) => typeof t === "string" && t.trim() !== "") &&
    new Set(tags).size === tags.length;
  if (!okTags) {
    fail(
      slug,
      'example.json: tags must be ["Forge"] and then the name of each pack, as in ["Forge", "Relix"]',
    );
  }
  const tabs = tabsMeta(slug, value["tabs"]);
  const input = value["input"] === undefined ? undefined : inputMeta(slug, "input", value["input"]);
  if (input === undefined && tabs.length === 0) {
    fail(slug, "example.json: the example has no input and no tabs");
  }
  const result = resultMeta(slug, value["result"]);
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
    result,
  };
}

/**
 * The sections of prose.html: each starts at a `<!--prose:NAME-->` line. Text before the first marker is an error, and so is
 * a name that is not in `allowed` or a section twice. `scope` names the kind of directory in the messages.
 */
export function parseProse(
  slug: string,
  text: string,
  allowed: readonly string[] = PROSE_SECTIONS,
  scope = "examples",
): Record<string, string> {
  const out: Record<string, string> = {};
  const parts = text.split(/^<!--prose:([a-z0-9:-]+)-->[ \t]*$/m);
  if ((parts[0] ?? "").trim() !== "") {
    throw new Error(`${scope}/${slug}: prose.html: text before the first <!--prose:NAME--> marker`);
  }
  for (let i = 1; i < parts.length; i += 2) {
    const name = parts[i] as string;
    if (!allowed.includes(name)) {
      throw new Error(`${scope}/${slug}: prose.html: unknown section "${name}"`);
    }
    if (out[name] !== undefined) {
      throw new Error(`${scope}/${slug}: prose.html: section "${name}" twice`);
    }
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

/** Where the generated files of the examples of a pack are, and which pack they belong to. */
export interface ExampleOrigin {
  /** The directory of the generated files, `<generated>/<slug>/`; the example's own directory when absent. */
  readonly generatedRoot?: string;
  readonly pack?: string;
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
export function readExample(
  slug: string,
  root: string = EXAMPLES_ROOT,
  origin: ExampleOrigin = {},
): ExampleFiles {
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
  const outDir = origin.generatedRoot === undefined ? dir : join(origin.generatedRoot, slug);
  const resultText = optional(outDir, "result.json");
  return {
    slug,
    pack: origin.pack ?? null,
    dir,
    outDir,
    meta,
    recipe,
    prose: parseProse(slug, proseText) as Partial<Record<ProseSection, string>>,
    input: meta.input === undefined ? null : read(meta.input.file),
    tabs: meta.tabs.map((t) => ({ name: t.name, bytes: read(t.file) })),
    result: resultText === null ? null : (JSON.parse(resultText) as ResultFile),
    relixText: optional(outDir, "relix.txt"),
    pageHtml: optional(outDir, "index.html"),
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
