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
 * The pinned manifest of "Try it in Forge" links for the Relix site (RELIX.md section 10.4): `gen/relix-links.json`.
 *
 * `makeLinks` builds the manifest in memory from the reference corpus (`test/corpus/reference-corpus.json`), the pack's
 * catalogue fragment and the word to page map of `gen/relix-reference.json`; `npm run gen:relix:links` writes it (through
 * `test/links.test.ts` with FORGE_LINKS_WRITE=1) and the test checks the committed file against it.
 *
 * Only the examples of reference pages (ids of the form `<path>.md#<n>`) are listed; the engine's probes are not.
 * Each entry carries `script`, the example's script after the normalisation below, and `sha256` is the hash of exactly it.
 *
 * The hash of an example. `sha256` is the SHA-256, as 64 lowercase hex digits, of the UTF-8 bytes of the example's script
 * after two changes, and no others: every CRLF (a carriage return followed by a line feed) becomes one LF, then the
 * whitespace at the very end of the text is removed (every trailing space, tab, CR, LF and any other character that `\s` of
 * a JavaScript regular expression matches). Whitespace inside the text, and at the start of it, is kept as it is.
 * The Relix site hashes its rendered code block the same way.
 *
 * An example is linked only if all of these hold: it is a valid example; its script imports (the importer of the pack,
 * RELIX.md section 9.2) with no refused statement and no expression without a step; the last query needs no name bound
 * (a name bound to an empty tab would bake nothing like the example); the link encodes; and the recipe that decoding the
 * link gives bakes in Node, through the pack's Worker, to the rows of the JVM answer for the example. Every other example
 * is listed in `unlinked` with the first reason that applies, in this order:
 *   invalid            the reference documents the example as one that is refused
 *   refused-statement  the script has a statement that the pack does not write (a source, an output)
 *   unbound-name       the query reads a relation that the script does not define
 *   blocked            the script does not read, an expression of the query has no step, or the recipe does not decode
 *   too-large          the link does not encode (the fragment is too long, or the recipe is over a limit)
 *   result-differs     the recipe bakes, but not to the rows of the JVM (or does not bake)
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import prettier from "prettier";
import { createPackLoader } from "@forge/packs";
import type { PackManifest, WorkerPackEntry } from "@forge/packs";
import type { Catalogue } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import { decodeShare, encodeShare } from "@forge/recipe";
import type { Recipe } from "@forge/recipe";
import { createBakerCore } from "@forge/worker";
import type { Baker } from "@forge/worker";
import { generate } from "../../../packages/packs/dist/gen/generate.js";
import { loadEngine } from "../src/engine.js";
import { analyseScript, buildScript } from "../src/import/index.js";
import type { DecomposeFn } from "../src/import/index.js";

const requireFromHere = createRequire(import.meta.url);
const here = (p: string): string => fileURLToPath(new URL(p, import.meta.url));
const repoRoot = here("../../../").replace(/\/$/, "");

/** The site of the app, as the links name it. */
export const FORGE_SITE = "https://forge.darkcollective.com";

/** The file that the manifest is committed as. */
export const LINKS_FILE = here("../gen/relix-links.json");

export type Reason =
  "refused-statement" | "unbound-name" | "blocked" | "too-large" | "result-differs" | "invalid";

export interface LinksManifest {
  format: 1;
  forge: string;
  relixCore: { version: string; commit: string };
  catalogue: string;
  words: Record<string, { url: string; pages: string[] }>;
  pages: Record<string, { words: string[] }>;
  examples: { id: string; script: string; sha256: string; url: string }[];
  unlinked: { id: string; script: string; sha256: string; reason: Reason }[];
}

export interface Example {
  readonly id: string;
  readonly valid: boolean;
  readonly script: string;
  readonly jvm: string;
}

/** The hash rule of the file header: CRLF to LF, trailing whitespace removed, UTF-8, SHA-256, lower case hex. */
export function scriptHash(script: string): string {
  return createHash("sha256").update(normaliseScript(script), "utf8").digest("hex");
}

/** The text that is hashed, and that the manifest carries as `script`: CRLF as LF, no whitespace at the very end. */
export function normaliseScript(script: string): string {
  return script.replace(/\r\n/g, "\n").replace(/\s+$/, "");
}

/** Every key sorted, at every depth (arrays keep their order), so that the file is the same whatever built it. */
function sorted(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sorted);
  if (v !== null && typeof v === "object") {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, x]) => [k, sorted(x)]),
    );
  }
  return v;
}

/**
 * The text of the file for a manifest: keys sorted, two-space indent, a newline at the end, in the form that the repository's
 * formatter keeps (short arrays on one line), so that `prettier --check` accepts the committed file.
 */
export async function manifestText(m: LinksManifest): Promise<string> {
  const config = (await prettier.resolveConfig(LINKS_FILE)) ?? {};
  return prettier.format(`${JSON.stringify(sorted(m), null, 2)}\n`, { ...config, parser: "json" });
}

/** The examples of the reference pages (ids `<path>.md#<n>`), in corpus order; the probes of the engine are not pages. */
export function readCorpus(): Example[] {
  const all = JSON.parse(readFileSync(here("./corpus/reference-corpus.json"), "utf8")) as Example[];
  return all.filter((e) => /^.+\.md#\d+$/.test(e.id));
}

/** A cell as the JVM writes it: text. A null stays null; a value that is not text is written as JSON. */
function cellText(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "string") return v;
  // A cell of a column of no fixed type is written with its kind: {"k":"NUMBER","v":"100000"}; a scalar is its text.
  if (typeof v === "object" && !Array.isArray(v)) {
    const o = v as { k?: unknown; v?: unknown };
    if (typeof o.k === "string" && typeof o.v === "string" && Object.keys(o).length === 2)
      return o.v;
  }
  return JSON.stringify(v);
}

interface Rows {
  names: string[];
  rows: (string | null)[][];
}

/** The rows of the last result of a JVM answer, or null when the answer is not a success with a result. */
function expectedRows(jvm: string): Rows | null {
  const a = JSON.parse(jvm) as {
    ok: boolean;
    results?: { columns: { name: string }[]; rows: unknown[][] }[];
  };
  const last = a.ok ? a.results?.at(-1) : undefined;
  if (last === undefined) return null;
  return { names: last.columns.map((c) => c.name), rows: last.rows.map((r) => r.map(cellText)) };
}

/** The pieces that the generator and the checks share, made once: the engine, the catalogue and a baker with the pack on. */
export interface LinksContext {
  readonly decompose: DecomposeFn;
  readonly catalogue: Catalogue;
  readonly fragment: Catalogue;
  /** The slug rule of the reference pages' URLs (`apps/web/src/pages/slug.ts`). */
  readonly slug: (text: string) => string;
  readonly baker: Baker;
  dispose(): Promise<void>;
}

export async function makeContext(): Promise<LinksContext> {
  const engine = await loadEngine();
  const core = JSON.parse(
    readFileSync(requireFromHere.resolve("@forge/ops/catalogue.json"), "utf8"),
  ) as Catalogue;
  // The app's own code, read by its path: the pack's project holds only the pack's files, so the compiler is not shown them.
  const web = `${repoRoot}/apps/web/src/pages`;
  const { catalogueWithPack } = (await import(/* @vite-ignore */ `${web}/examples.ts`)) as {
    catalogueWithPack(core: Catalogue, fragment: Catalogue): Catalogue;
  };
  const { slugSegment } = (await import(/* @vite-ignore */ `${web}/slug.ts`)) as {
    slugSegment(text: string): string;
  };
  const generated = await generate({ repoRoot, corePinsRoot: `${repoRoot}/packages/ops` });
  const f = generated.fragments.find((x) => x.id === "relix");
  if (f === undefined) throw new Error(`no relix fragment: ${JSON.stringify(generated.problems)}`);
  const fragment = JSON.parse(f.catalogue) as Catalogue;
  const manifest = JSON.parse(
    readFileSync(`${repoRoot}/packs/relix/manifest.json`, "utf8"),
  ) as PackManifest;
  const entry: WorkerPackEntry = {
    requires: [],
    vocabularies: ["relix"],
    kinds: ["relation", "relix-expr"],
    effects: [],
    conversions: manifest.conversions ?? [],
    load: () => import("@forge/pack-relix/worker"),
  };
  const loader = createPackLoader({
    core: createNodeProvider(`${repoRoot}/packages/ops`),
    packs: { relix: entry },
  });
  const baker = createBakerCore({ packLoader: loader, hardKill: true });
  await baker.init({ packs: ["relix"] });
  return {
    decompose: (t) => engine.decompose(t),
    catalogue: catalogueWithPack(core, fragment),
    fragment,
    slug: slugSegment,
    baker,
    dispose: () => baker.dispose(),
  };
}

/** The rows that a recipe bakes to (as text cells), or null when it does not bake. */
export async function bakedRows(ctx: LinksContext, recipe: Recipe): Promise<Rows | null> {
  const baked = await ctx.baker.bake(recipe, new Uint8Array(), { inputs: [] });
  if (!baked.ok) return null;
  const out = (
    baked as {
      output: {
        text: string | null;
        view?: { columns: { name: string }[]; rows: unknown[][]; total: number };
      };
    }
  ).output;
  // The view holds every cell as the text that the app shows; it is cut at a number of rows, and then the JSON text is read.
  const v = out.view;
  if (v !== undefined && v.total === v.rows.length) {
    return { names: v.columns.map((c) => c.name), rows: v.rows.map((r) => r.map(cellText)) };
  }
  if (out.text === null) return null;
  const t = JSON.parse(out.text) as { columns: { name: string }[]; rows: unknown[][] };
  return { names: t.columns.map((c) => c.name), rows: t.rows.map((r) => r.map(cellText)) };
}

/** A decimal as sign, digits and exponent with no zero to spare (so 100.0000000000, 1E+2 and 100 agree); null if not one. */
function decimalForm(s: string): string | null {
  const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(s);
  if (m === null || ((m[2] ?? "") === "" && (m[3] ?? "") === "")) return null;
  const frac = m[3] ?? "";
  const digits = `${m[2] ?? ""}${frac}`.replace(/^0+/, "");
  const trimmed = digits.replace(/0+$/, "");
  const exp = Number(m[4] ?? "0") - frac.length + (digits.length - trimmed.length);
  return trimmed === "" ? "0" : `${m[1] === "-" ? "-" : ""}${trimmed}e${exp}`;
}

/** Two cells are the same when their text is, or when both are decimals of the same value (the JVM writes 100.0000000000). */
function sameCell(a: string | null, b: string | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  const x = decimalForm(a);
  return x !== null && x === decimalForm(b);
}

function sameRows(a: Rows, b: Rows): boolean {
  return (
    JSON.stringify(a.names) === JSON.stringify(b.names) &&
    a.rows.length === b.rows.length &&
    a.rows.every((r, i) => {
      const w = b.rows[i] ?? [];
      return r.length === w.length && r.every((c, j) => sameCell(c, w[j] ?? null));
    })
  );
}

/** Whether the recipe that a link opens bakes to the rows of the example's JVM answer. */
export async function linkBakesToJvm(
  ctx: LinksContext,
  fragment: string,
  jvm: string,
): Promise<boolean> {
  const want = expectedRows(jvm);
  if (want === null) return false;
  const dec = await decodeShare(fragment, { catalogue: ctx.catalogue, pins: "strict" });
  if (!dec.ok) return false;
  try {
    const got = await bakedRows(ctx, dec.recipe);
    return got !== null && sameRows(got, want);
  } catch {
    return false;
  }
}

/** The link's fragment for an example, or the reason it has none. Never throws for an example's own faults. */
export async function linkOf(
  ctx: LinksContext,
  ex: Example,
): Promise<{ fragment: string } | { reason: Reason }> {
  if (!ex.valid) return { reason: "invalid" };
  const a = analyseScript(ex.script, ctx.decompose);
  if (!a.ok) return { reason: "blocked" };
  if (a.refused.length > 0) return { reason: "refused-statement" };
  const q = a.queries.at(-1);
  if (q === undefined || q.blocked.length > 0) return { reason: "blocked" };
  if (q.names.length > 0) return { reason: "unbound-name" };
  const b = buildScript(
    { request: "build", text: ex.script, query: q.id, bindings: {} },
    ctx.decompose,
  );
  if (!b.ok) return { reason: "blocked" };
  const recipe = { forge: 1, steps: b.steps } as unknown as Recipe;
  const enc = await encodeShare({ recipe, tabs: [] }, { catalogue: ctx.catalogue });
  if (!enc.ok) return { reason: "too-large" };
  return (await linkBakesToJvm(ctx, enc.fragment, ex.jvm))
    ? { fragment: enc.fragment }
    : { reason: "result-differs" };
}

/** The whole manifest, from the corpus and the pack as they are now. */
export async function makeLinks(ctx: LinksContext): Promise<LinksManifest> {
  const reference = JSON.parse(readFileSync(here("../gen/relix-reference.json"), "utf8")) as {
    source: { version: string; commit: string };
    words: Record<string, string[]>;
  };
  const words: LinksManifest["words"] = {};
  const pages = new Map<string, string[]>();
  for (const op of ctx.fragment.ops.filter((o) => o.vocab === "relix")) {
    const docs = reference.words[op.name] ?? [];
    words[op.qname] = {
      url: `${FORGE_SITE}/ops/${ctx.slug(op.vocab)}/${ctx.slug(op.name)}/`,
      pages: [...docs].sort(),
    };
    for (const p of docs) pages.set(p, [...(pages.get(p) ?? []), op.qname]);
  }
  const examples: LinksManifest["examples"] = [];
  const unlinked: LinksManifest["unlinked"] = [];
  for (const ex of readCorpus()) {
    const script = normaliseScript(ex.script);
    const sha256 = scriptHash(ex.script);
    const r = await linkOf(ctx, ex);
    if ("fragment" in r)
      examples.push({ id: ex.id, script, sha256, url: `${FORGE_SITE}/#${r.fragment}` });
    else unlinked.push({ id: ex.id, script, sha256, reason: r.reason });
  }
  return {
    format: 1,
    forge: FORGE_SITE,
    relixCore: { version: reference.source.version, commit: reference.source.commit },
    catalogue: ctx.catalogue.version,
    words,
    pages: Object.fromEntries([...pages].map(([p, w]) => [p, { words: w.sort() }])),
    examples,
    unlinked,
  };
}
