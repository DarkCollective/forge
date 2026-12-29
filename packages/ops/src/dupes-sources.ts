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
 * The sources the duplicate check reads, from disk (Node only; used by `dupes.test.ts` and `scripts/dupes.ts`): the
 * core `vocab/*.fth` and those of every pack under `packs/`, with the primitives of each.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import type { SourceFile } from "./types.js";

/** Generated data files of packs: tables, not helpers anyone wrote. */
export const GENERATED_FTH: ReadonlySet<string> = new Set(["ucd.fth", "ucdconf.fth"]);

export interface DupeSources {
  readonly files: SourceFile[];
  /** The pack primitives as `vocab:name`. */
  readonly primitives: Set<string>;
}

/** The `.fth` files of a directory, sorted, without the generated ones. */
export function fthFilesOf(dir: string): SourceFile[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".fth") && !GENERATED_FTH.has(name))
    .sort()
    .map((name) => ({ name, text: readFileSync(`${dir}/${name}`, "utf8") }));
}

/**
 * The private primitive names a `src/prims/<vocab>.ts` of a pack defines, as `vocab:name`. Read from the text, since a
 * pack's TypeScript need not be built: every string literal that starts with `_` is taken for a name (a pack's
 * primitives are private words of the vocabulary the file is named after).
 */
export function primitiveNamesInSource(vocab: string, source: string): string[] {
  return [...source.matchAll(/"(_[^"\s\\]*)"/g)].map((m) => `${vocab}:${m[1] as string}`);
}

/** The vocabularies and primitives of every pack directory under `packsDir` (with or without a trailing slash). */
export function packSources(packsDir: string): DupeSources {
  const base = packsDir.replace(/\/+$/, "");
  const files: SourceFile[] = [];
  const primitives = new Set<string>();
  // a plain file under packs/ has no vocab or src/prims inside, so it adds nothing
  const packs = [...readdirSync(base)].sort();
  for (const pack of packs) {
    files.push(...fthFilesOf(`${base}/${pack}/vocab`));
    const prims = `${base}/${pack}/src/prims`;
    if (!existsSync(prims)) continue;
    for (const name of readdirSync(prims).sort()) {
      if (!name.endsWith(".ts") || name.endsWith(".d.ts") || name.endsWith(".test.ts")) continue;
      const source = readFileSync(`${prims}/${name}`, "utf8");
      for (const prim of primitiveNamesInSource(name.slice(0, -3), source)) primitives.add(prim);
    }
  }
  return { files, primitives };
}
