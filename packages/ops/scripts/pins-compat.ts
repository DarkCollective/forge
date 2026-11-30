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
 * `npm run -s pins:compat -w @forge/ops -- --previous <catalogue.json> [--previous-vocab <dir>] [--write]`
 * (RECIPES-1.2.md section 9.2, TOOLKIT.md T27). Computes `vocab/pins-compat.json`: for each op that is in both the
 * previous release's catalogue and the current one, the old hash is recorded as a previous hash iff
 *
 *   - the op's vectors are identical in both releases (the same JSON entries, in the same order, in the vector
 *     file; entries are compared by value, so the order of keys does not matter),
 *   - the op has at least one vector (an op with none asserts nothing, so it gets none),
 *   - its `effect` text is equal, and
 *   - the vectors pass in the new tree (`vectorsPass`; the build's `vectors.test.ts` is the proof, see below).
 *
 * The op's own earlier previous hashes (those of the previous catalogue) are kept, after the new one and up to the
 * cap of 4, newest first, and are never equal to the current hash. An op whose vectors changed, that is new, whose
 * effect changed or that has no vectors gets no entry at all: its old pins warn, which is the information a pin
 * exists to give. An op whose hash did not change keeps its earlier previous hashes unchanged.
 *
 * The previous catalogue is the `dist/catalogue.json` of a build of the previous release's git tag (a `git worktree`
 * of the tag, `npm ci`, `npm run build -w @forge/ops`), and its vector files are that tree's `vocab/*.test.json`.
 * Without `--previous` the script compares the current tree with itself, so it prints `{}` and the summary of an
 * empty comparison; `--write` needs `--previous`.
 *
 * Output: the JSON document on stdout (keys sorted by code point, two-space indent, a trailing newline) and a
 * one-line summary on stderr; with `--write` the document goes to `vocab/pins-compat.json` instead.
 *
 * The pure functions are exported so `pins-compat.test.ts` can run them on two fixture catalogues; `main` reads the
 * tree and needs the built package (`dist/catalogue.json`). The script does not run the vectors: that the vectors
 * pass in the new tree is what `npm test` proves, and it must be green on the tree the file is committed with.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Catalogue, CatalogueOp, PinsCompat, VectorFile } from "../dist/types.js";

/** `previousHashes` holds at most this many entries per op (RECIPES-1.2.md section 9.2). */
const MAX_PREVIOUS_HASHES = 4;

const HASH_RE = /^[0-9a-f]{64}$/;

export interface PinsCompatInput {
  /** The catalogue built from the previous release's tag. */
  readonly previous: Pick<Catalogue, "ops">;
  /** The catalogue of this tree. */
  readonly current: Pick<Catalogue, "ops">;
  /** The vector files of the previous release. */
  readonly previousVectors: readonly VectorFile[];
  /** The vector files of this tree. */
  readonly currentVectors: readonly VectorFile[];
  /** True iff every vector of the op passes in this tree. Absent: the caller vouches for all of them. */
  readonly vectorsPass?: (qname: string) => boolean;
}

/** Why an op that is in both catalogues and changed its hash got no entry. */
export type Withheld = "vectors-changed" | "no-vectors" | "effect-changed" | "vectors-fail";

export interface PinsCompatResult {
  readonly compat: PinsCompat;
  /** The ops present in both catalogues whose hash changed and that got no previous hash, with the reason. */
  readonly withheld: ReadonlyMap<string, Withheld>;
  /** The ops present in both catalogues whose hash changed. */
  readonly changed: number;
}

function cp(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) {
    const d = (x[i] as string).codePointAt(0)! - (y[i] as string).codePointAt(0)!;
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

/** JSON with the keys of every object sorted, so that two equal values give the same text. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const o = value as Record<string, unknown>;
    const keys = Object.keys(o).sort(cp);
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** The canonical text of every vector of an op: the entries of the files whose `op` is its name or an alias, in file order. */
function vectorsOf(files: readonly VectorFile[], op: CatalogueOp): string[] {
  const names = new Set([op.qname, ...op.aliases]);
  const out: string[] = [];
  for (const file of files) {
    if (file.vocab !== op.vocab) continue;
    for (const v of file.vectors) {
      const name = (v as { readonly op?: unknown } | null)?.op;
      if (typeof name === "string" && names.has(name)) out.push(canonicalJson(v));
    }
  }
  return out;
}

/** Computes the previous hashes (RECIPES-1.2.md section 9.2). Pure. */
export function computePinsCompat(input: PinsCompatInput): PinsCompatResult {
  const before = new Map(input.previous.ops.map((o) => [o.qname, o]));
  const compat: Record<string, readonly string[]> = {};
  const withheld = new Map<string, Withheld>();
  let changed = 0;
  for (const op of input.current.ops) {
    const old = before.get(op.qname);
    if (old === undefined) continue;
    const earlier = (old.previousHashes ?? []).filter((h) => HASH_RE.test(h));
    let list: string[];
    if (old.hash === op.hash) {
      list = earlier;
    } else {
      changed++;
      const was = vectorsOf(input.previousVectors, old);
      const now = vectorsOf(input.currentVectors, op);
      let why: Withheld | undefined;
      if (was.length === 0 || now.length === 0) why = "no-vectors";
      else if (was.length !== now.length || was.some((v, i) => v !== now[i]))
        why = "vectors-changed";
      else if (old.effect !== op.effect) why = "effect-changed";
      else if (input.vectorsPass?.(op.qname) === false) why = "vectors-fail";
      if (why !== undefined) {
        withheld.set(op.qname, why);
        continue;
      }
      list = [old.hash, ...earlier];
    }
    const kept = [...new Set(list)].filter((h) => h !== op.hash).slice(0, MAX_PREVIOUS_HASHES);
    if (kept.length > 0) compat[op.qname] = kept;
  }
  return { compat, withheld, changed };
}

/** The text of `pins-compat.json`: keys sorted by code point, two-space indent, a trailing newline. */
export function renderPinsCompat(compat: PinsCompat): string {
  const sorted: Record<string, readonly string[]> = {};
  for (const k of Object.keys(compat).sort(cp)) sorted[k] = compat[k] as readonly string[];
  return `${JSON.stringify(sorted, null, 2)}\n`;
}

/** The one-line summary that goes to stderr. */
export function summarise(result: PinsCompatResult): string {
  const reasons = new Map<Withheld, number>();
  for (const why of result.withheld.values()) reasons.set(why, (reasons.get(why) ?? 0) + 1);
  const detail = [...reasons].sort((a, b) => cp(a[0], b[0])).map(([w, n]) => `${w} ${n}`);
  return (
    `pins:compat: ${result.changed} ops changed their hash; ${Object.keys(result.compat).length} ops list previous hashes` +
    (detail.length === 0 ? "" : `; withheld: ${detail.join(", ")}`) +
    "\n"
  );
}

function readVectorFiles(dir: string): VectorFile[] {
  return readdirSync(dir)
    .filter((n) => n.endsWith(".test.json"))
    .sort(cp)
    .map((n) => ({
      vocab: n.slice(0, -".test.json".length),
      vectors: JSON.parse(readFileSync(`${dir}/${n}`, "utf8")) as unknown[],
    }));
}

function option(args: readonly string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i < 0 ? undefined : args[i + 1];
}

function main(): void {
  const args = process.argv.slice(2);
  // `scripts/` (source) and `dist-scripts/` (compiled) both sit directly under the package root.
  const root = resolve(fileURLToPath(import.meta.url), "..", "..");
  const currentPath = `${root}/dist/catalogue.json`;
  if (!existsSync(currentPath)) {
    throw new Error("dist/catalogue.json is missing: run `npm run build -w @forge/ops`");
  }
  const current = JSON.parse(readFileSync(currentPath, "utf8")) as Catalogue;
  const write = args.includes("--write");
  const previousPath = option(args, "--previous");
  if (write && previousPath === undefined) throw new Error("--write needs --previous");
  const previous =
    previousPath === undefined
      ? current
      : (JSON.parse(readFileSync(previousPath, "utf8")) as Catalogue);
  const previousVocab =
    previousPath === undefined
      ? `${root}/vocab`
      : (option(args, "--previous-vocab") ?? resolve(previousPath, "..", "..", "vocab"));
  const result = computePinsCompat({
    previous,
    current,
    previousVectors: readVectorFiles(previousVocab),
    currentVectors: readVectorFiles(`${root}/vocab`),
  });
  const text = renderPinsCompat(result.compat);
  if (write) writeFileSync(`${root}/vocab/pins-compat.json`, text);
  else process.stdout.write(text);
  process.stderr.write(summarise(result));
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    main();
  } catch (e: unknown) {
    process.stderr.write(`pins:compat failed: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = 1;
  }
}
