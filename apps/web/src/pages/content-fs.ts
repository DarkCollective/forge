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
// The content of the packs (UI.md section 8.4): the examples and the guides that a pack carries in `packs/<id>/examples/` and
// `packs/<id>/guides/`, and the directories of their generated files in apps/web/pages/packs/<id>/{examples,guides}/<slug>/.
// Node only, written without imports from the rest of the app, like examples-fs.ts and guides-fs.ts, so that the build config
// (vite.pages.ts), the unit tests and the end-to-end specs list the same directories and none of them has a list of its own.
// The stable packs are the directories of `packs/` that hold a manifest.json with `"channel": "stable"` (the set that the
// reference pages are made for); an internal pack gets no pages.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { listExamples, readExample } from "./examples-fs.js";
import type { ExampleFiles } from "./examples-fs.js";
import { listGuides, readGuide } from "./guides-fs.js";
import type { GuideFiles } from "./guides-fs.js";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");

/** The two roots of the content of packs: where the packs are, and where the generated files and pages are committed. */
export interface ContentRoots {
  /** `packs/` of the checkout: `<id>/manifest.json`, `<id>/examples/` and `<id>/guides/`. */
  readonly packsDir: string;
  /** `apps/web/pages/packs/`: `<id>/examples/<slug>/` and `<id>/guides/<slug>/`. */
  readonly generatedDir: string;
}

export const CONTENT_ROOTS: ContentRoots = {
  packsDir: join(repo, "packs"),
  generatedDir: join(repo, "apps", "web", "pages", "packs"),
};

export interface PackInfo {
  readonly id: string;
  readonly name: string;
  readonly channel: string;
  /** The names of the vocabularies the pack adds. */
  readonly vocabularies: readonly string[];
}

/** The packs of `packsDir` (a directory with a manifest.json, not starting with `_` or `.`), by id. */
export function readPacks(roots: ContentRoots = CONTENT_ROOTS): PackInfo[] {
  if (!existsSync(roots.packsDir)) return [];
  const out: PackInfo[] = [];
  for (const dir of readdirSync(roots.packsDir).sort()) {
    if (dir.startsWith("_") || dir.startsWith(".")) continue;
    const file = join(roots.packsDir, dir, "manifest.json");
    if (!existsSync(file)) continue;
    const m = JSON.parse(readFileSync(file, "utf8")) as {
      id: string;
      name: string;
      channel: string;
      vocabularies?: { name: string }[];
    };
    out.push({
      id: m.id,
      name: m.name,
      channel: m.channel,
      vocabularies: (m.vocabularies ?? []).map((v) => v.name),
    });
  }
  return out;
}

/** The ids of the stable packs, in id order. */
export const stablePackIds = (roots: ContentRoots = CONTENT_ROOTS): string[] =>
  readPacks(roots)
    .filter((p) => p.channel === "stable")
    .map((p) => p.id);

/** The directories of one pack's content. */
export function packDirs(
  roots: ContentRoots,
  id: string,
): { examples: string; examplesOut: string; guides: string; guidesOut: string } {
  return {
    examples: join(roots.packsDir, id, "examples"),
    examplesOut: join(roots.generatedDir, id, "examples"),
    guides: join(roots.packsDir, id, "guides"),
    guidesOut: join(roots.generatedDir, id, "guides"),
  };
}

export const listPackExamples = (roots: ContentRoots, id: string): string[] =>
  existsSync(packDirs(roots, id).examples) ? listExamples(packDirs(roots, id).examples) : [];

export const listPackGuides = (roots: ContentRoots, id: string): string[] =>
  listGuides(packDirs(roots, id).guides);

export function readPackExample(roots: ContentRoots, id: string, slug: string): ExampleFiles {
  const d = packDirs(roots, id);
  return readExample(slug, d.examples, { pack: id, generatedRoot: d.examplesOut });
}

export function readPackGuide(roots: ContentRoots, id: string, slug: string): GuideFiles {
  const d = packDirs(roots, id);
  return readGuide(slug, d.guides, { pack: id, generatedRoot: d.guidesOut });
}

/** Every example of every stable pack, in pack order and then in index order. */
export function packExamples(roots: ContentRoots = CONTENT_ROOTS): ExampleFiles[] {
  return stablePackIds(roots).flatMap((id) =>
    listPackExamples(roots, id).map((slug) => readPackExample(roots, id, slug)),
  );
}

/** Every guide of every stable pack, in pack order and then in page order. */
export function packGuides(roots: ContentRoots = CONTENT_ROOTS): GuideFiles[] {
  return stablePackIds(roots).flatMap((id) =>
    listPackGuides(roots, id).map((slug) => readPackGuide(roots, id, slug)),
  );
}

export const guidePath = (pack: string, slug: string): string => `/packs/${pack}/guides/${slug}/`;

const dirs = (path: string): string[] =>
  existsSync(path)
    ? readdirSync(path, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort()
    : [];

/**
 * The generated directories that have no source: a guide, an example or a stage that the pack no longer has, or a pack that is
 * not in the build. Each is named by its path relative to the generated root. The directory `_template` is not content.
 */
export function generatedOrphans(roots: ContentRoots = CONTENT_ROOTS): string[] {
  const stable = new Set(stablePackIds(roots));
  const out: string[] = [];
  for (const id of dirs(roots.generatedDir).filter((d) => !d.startsWith("_"))) {
    if (!stable.has(id)) {
      out.push(id);
      continue;
    }
    const d = packDirs(roots, id);
    const have = (kind: "examples" | "guides"): Set<string> =>
      new Set(kind === "examples" ? listPackExamples(roots, id) : listPackGuides(roots, id));
    for (const kind of ["examples", "guides"] as const) {
      const source = have(kind);
      for (const slug of dirs(kind === "examples" ? d.examplesOut : d.guidesOut)) {
        if (!source.has(slug)) out.push(`${id}/${kind}/${slug}`);
      }
    }
    for (const slug of listPackGuides(roots, id)) {
      const stages = readPackGuide(roots, id, slug).stages.length;
      for (const s of dirs(join(d.guidesOut, slug))) {
        const n = /^stage-(\d+)$/.exec(s)?.[1];
        if (n === undefined || Number(n) > stages) out.push(`${id}/guides/${slug}/${s}`);
      }
    }
  }
  return out;
}

/** The Vite entries of the generated pages, by key and path relative to apps/web, and what the build skipped. */
export interface PageEntries {
  readonly entries: Record<string, string>;
  /** A generated directory of a pack that is not in the build: skipped. */
  readonly warnings: string[];
}

/**
 * The entries `packs/<id>/{guides,examples}/<slug>` of the build, from the generated directories that have an index.html and
 * whose pack is in the build. A generated directory of another pack is skipped with a warning; the unit test fails on it.
 */
export function generatedPageEntries(roots: ContentRoots = CONTENT_ROOTS): PageEntries {
  const stable = new Set(stablePackIds(roots));
  const entries: Record<string, string> = {};
  const warnings: string[] = [];
  for (const id of dirs(roots.generatedDir).filter((d) => !d.startsWith("_"))) {
    if (!stable.has(id)) {
      warnings.push(`pages/packs/${id} is skipped: ${id} is not a stable pack of this build`);
      continue;
    }
    for (const kind of ["guides", "examples"] as const) {
      for (const slug of dirs(join(roots.generatedDir, id, kind))) {
        if (existsSync(join(roots.generatedDir, id, kind, slug, "index.html"))) {
          entries[`packs/${id}/${kind}/${slug}`] = `./pages/packs/${id}/${kind}/${slug}/index.html`;
        }
      }
    }
  }
  return { entries, warnings };
}
