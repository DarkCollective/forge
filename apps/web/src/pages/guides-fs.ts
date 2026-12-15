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
// The guides on disk (UI.md section 8.4): one directory per guide in a pack, `packs/<id>/guides/<slug>/`, with a subdirectory
// `stage-N/` for each stage, and the generated files (the result of each stage, and the page) in a directory beside the
// pack's others in the checkout, `apps/web/pages/packs/<id>/guides/<slug>/`. Node only, written without imports from the
// rest of the app, so that the build config, the unit tests and the end-to-end specs read the same directories. Reading is
// all this file does: it checks that the files are there and well formed and fails with a message that names the
// directory and the file. What the files mean (the operations, the links, the numbers) is checked by guides.ts.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  GUIDE_SCOPE,
  inputMeta,
  isRecord,
  parseProse,
  resultMeta,
  str,
  tabsMeta,
} from "./examples-fs.js";
import type { InputMeta, ResultFile, ResultView, TabMeta } from "./examples-fs.js";

/** A guide has one to ten stages (the style rule asks for about 8). */
export const MAX_STAGES = 10;

/** Where a reader goes from a stage: `when` is a plain-text line, `to` is `stage-M` or `guide:<slug>`. */
export interface StageNext {
  readonly when: string;
  readonly to: string;
}

export interface StageMeta {
  /** One plain-text line: the heading of the stage, and what the site search indexes. */
  readonly question: string;
  readonly input?: InputMeta;
  readonly tabs: readonly TabMeta[];
  /** `stage-N/recipe.json`. */
  readonly pipeline: string;
  readonly result: { readonly view: ResultView; readonly caption: string };
  /** Absent: continue to the next stage. An empty list ends the guide. */
  readonly next?: readonly StageNext[];
}

/** guide.json. */
export interface GuideMeta {
  readonly title: string;
  readonly summary: string;
  readonly description?: string;
  readonly order: number;
  /** The ids of the packs that the stages need, in id order. Derived and checked. */
  readonly packs: readonly string[];
  readonly stages: readonly StageMeta[];
}

export interface StageFiles {
  /** From 1. */
  readonly n: number;
  /** `stage-N/` of the guide. */
  readonly dir: string;
  /** The directory of the generated result: `<generated>/<slug>/stage-N/`. */
  readonly outDir: string;
  readonly meta: StageMeta;
  readonly recipe: unknown;
  readonly input: Uint8Array | null;
  readonly tabs: readonly { readonly name: string; readonly bytes: Uint8Array }[];
  /** null until the refresh has written it. */
  readonly result: ResultFile | null;
}

export interface GuideFiles {
  readonly slug: string;
  /** The id of the pack the guide lives in. */
  readonly pack: string;
  readonly dir: string;
  /** The directory of the generated page. */
  readonly outDir: string;
  readonly meta: GuideMeta;
  readonly prose: Readonly<Record<string, string>>;
  readonly stages: readonly StageFiles[];
  /** The generated page, null until the refresh has written it. */
  readonly pageHtml: string | null;
}

/** The names of the sections of prose.html: `intro`, and `stage-N:question`, `stage-N:read` and `stage-N:decide` for each stage. */
export function guideSections(stageCount: number): string[] {
  const out = ["intro"];
  for (let n = 1; n <= stageCount; n++) {
    out.push(`stage-${n}:question`, `stage-${n}:read`, `stage-${n}:decide`);
  }
  return out;
}

/** The slugs and the stage directories are `a-z`, `0-9` and `-`. */
export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const fail = (slug: string, message: string): never => {
  throw new Error(`guides/${slug}: ${message}`);
};

/** Checks guide.json and returns it typed. Shapes only: what the stages mean is checked by guides.ts. */
export function parseGuideMeta(slug: string, value: unknown): GuideMeta {
  const S = GUIDE_SCOPE;
  if (!isRecord(value)) return fail(slug, "guide.json must be an object");
  const known = new Set(["title", "summary", "description", "order", "packs", "stages"]);
  for (const k of Object.keys(value))
    if (!known.has(k)) fail(slug, `guide.json: unknown key "${k}"`);
  const title = str(slug, "title", value["title"], S);
  const summary = str(slug, "summary", value["summary"], S);
  if (summary.includes("\n")) fail(slug, "guide.json: summary is one line");
  const order = value["order"];
  if (typeof order !== "number" || !Number.isFinite(order)) {
    fail(slug, "guide.json: order must be a number");
  }
  const packs = value["packs"];
  if (!Array.isArray(packs) || packs.some((p) => typeof p !== "string" || !SLUG.test(p))) {
    fail(slug, "guide.json: packs must be a list of pack ids");
  }
  const stagesIn = value["stages"];
  if (!Array.isArray(stagesIn) || stagesIn.length < 1 || stagesIn.length > MAX_STAGES) {
    fail(slug, `guide.json: stages must be a list of one to ${MAX_STAGES} stages`);
  }
  const stages = (stagesIn as unknown[]).map((raw, i): StageMeta => {
    const where = `stages[${i}]`;
    if (!isRecord(raw)) return fail(slug, `guide.json: ${where} must be an object`);
    const keys = new Set(["question", "input", "tabs", "pipeline", "result", "next"]);
    for (const k of Object.keys(raw)) {
      if (!keys.has(k)) fail(slug, `guide.json: ${where}: unknown key "${k}"`);
    }
    const question = str(slug, `${where}.question`, raw["question"], S);
    if (question.includes("\n")) fail(slug, `guide.json: ${where}.question is one line`);
    const tabs = tabsMeta(slug, raw["tabs"], S);
    const input =
      raw["input"] === undefined ? undefined : inputMeta(slug, `${where}.input`, raw["input"], S);
    if (input === undefined && tabs.length === 0) {
      fail(slug, `guide.json: ${where} has no input and no tabs`);
    }
    const pipeline = str(slug, `${where}.pipeline`, raw["pipeline"], S);
    if (pipeline !== `stage-${i + 1}/recipe.json`) {
      fail(slug, `guide.json: ${where}.pipeline must be "stage-${i + 1}/recipe.json"`);
    }
    let next: StageNext[] | undefined;
    if (raw["next"] !== undefined) {
      if (!Array.isArray(raw["next"])) fail(slug, `guide.json: ${where}.next must be a list`);
      next = (raw["next"] as unknown[]).map((n, j) => {
        if (!isRecord(n) || Object.keys(n).some((k) => k !== "when" && k !== "to")) {
          return fail(slug, `guide.json: ${where}.next[${j}] must be { when, to }`);
        }
        const when = str(slug, `${where}.next[${j}].when`, n["when"], S);
        if (when.includes("\n")) fail(slug, `guide.json: ${where}.next[${j}].when is one line`);
        const to = str(slug, `${where}.next[${j}].to`, n["to"], S);
        return { when, to };
      });
    }
    return {
      question,
      ...(input === undefined ? {} : { input }),
      tabs,
      pipeline,
      result: resultMeta(slug, raw["result"], S),
      ...(next === undefined ? {} : { next }),
    };
  });
  return {
    title,
    summary,
    ...(value["description"] === undefined
      ? {}
      : { description: str(slug, "description", value["description"], S) }),
    order: order as number,
    packs: packs as string[],
    stages,
  };
}

function readJson(slug: string, dir: string, file: string): unknown {
  try {
    return JSON.parse(readFileSync(join(dir, file), "utf8"));
  } catch (e) {
    return fail(slug, `${file}: ${(e as Error).message}`);
  }
}

const optional = (dir: string, file: string): string | null =>
  existsSync(join(dir, file)) ? readFileSync(join(dir, file), "utf8") : null;

/** The slugs of the guides (directories with a guide.json), in page order: `order`, then slug. */
export function listGuides(root: string): string[] {
  if (!existsSync(root)) return [];
  const slugs = readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(root, d.name, "guide.json")))
    .map((d) => d.name);
  const order = (slug: string): number => {
    const v = readJson(slug, join(root, slug), "guide.json");
    return isRecord(v) && typeof v["order"] === "number" ? v["order"] : 0;
  };
  return slugs.sort((a, b) => order(a) - order(b) || (a < b ? -1 : a > b ? 1 : 0));
}

/** Where the generated files of the guides of a pack are, and which pack they belong to. */
export interface GuideOrigin {
  readonly pack: string;
  /** `<generated>/<slug>/` holds the page and `stage-N/result.json`. */
  readonly generatedRoot: string;
}

/**
 * Reads one guide. Throws, naming the file, when something is missing or malformed: a stage directory that is not numbered
 * from 1 with no gap, a stage without its pipeline or its input files, a prose.html with a missing or unknown section.
 */
export function readGuide(slug: string, root: string, origin: GuideOrigin): GuideFiles {
  if (!SLUG.test(slug)) fail(slug, "the directory name must be a slug (a-z, 0-9, -)");
  const dir = join(root, slug);
  const outDir = join(origin.generatedRoot, slug);
  const meta = parseGuideMeta(slug, readJson(slug, dir, "guide.json"));
  const found = readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name.startsWith("stage-"))
    .map((d) => d.name)
    .sort();
  const wanted = meta.stages.map((_, i) => `stage-${i + 1}`).sort();
  if (JSON.stringify(found) !== JSON.stringify(wanted)) {
    fail(
      slug,
      `the stage directories are ${JSON.stringify(found)} but guide.json has ${meta.stages.length} stages: they are numbered from 1 with no gap`,
    );
  }
  const proseText = optional(dir, "prose.html");
  if (proseText === null) return fail(slug, "prose.html is missing");
  const allowed = guideSections(meta.stages.length);
  const prose = parseProse(slug, proseText, allowed, "guides");
  for (const name of allowed) {
    if (prose[name] === undefined) fail(slug, `prose.html has no <!--prose:${name}--> section`);
  }
  const stages = meta.stages.map((m, i): StageFiles => {
    const n = i + 1;
    const sdir = join(dir, `stage-${n}`);
    const read = (file: string): Uint8Array => {
      if (!existsSync(join(sdir, file))) {
        return fail(slug, `stage-${n}/${file} is missing (guide.json names it)`);
      }
      return new Uint8Array(readFileSync(join(sdir, file)));
    };
    const sout = join(outDir, `stage-${n}`);
    const resultText = optional(sout, "result.json");
    return {
      n,
      dir: sdir,
      outDir: sout,
      meta: m,
      recipe: readJson(slug, dir, m.pipeline),
      input: m.input === undefined ? null : read(m.input.file),
      tabs: m.tabs.map((t) => ({ name: t.name, bytes: read(t.file) })),
      result: resultText === null ? null : (JSON.parse(resultText) as ResultFile),
    };
  });
  return {
    slug,
    pack: origin.pack,
    dir,
    outDir,
    meta,
    prose,
    stages,
    pageHtml: optional(outDir, "index.html"),
  };
}
