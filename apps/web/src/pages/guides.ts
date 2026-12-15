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
// The Guides of a pack (UI.md section 8.4): the checks that need no files and no run, and the share link of a stage. Pure.
// guides-fs.ts reads a guide, guides-page.ts makes its page, content-harness.ts runs the stages, and guides.test.ts applies
// every check here to the guides of the packs and to hostile fixtures. Each check returns the problems it finds, as
// sentences that name the stage and say what to change, so a failing test tells an author what to do.
import { flCalls, opNames } from "./examples-fs.js";
import type { InputMeta, ResultFile } from "./examples-fs.js";
import type { GuideFiles, StageFiles } from "./guides-fs.js";
import { MAX_STAGES } from "./guides-fs.js";
import type { ExampleSources } from "./examples.js";
import type { Recipe } from "@forge/recipe";

/** An input larger than this makes a link too long to paste (UI.md section 8.4, authoring rules). */
export const MAX_INPUT_BYTES = 4096;
/** The longest `Open in Forge` fragment of a stage, in characters. */
export const MAX_LINK_CHARS = 8000;
/** The labels of the effects that make a run differ from the last (UI.md section 8.4, "Deterministic"). */
export const NONDETERMINISTIC: readonly string[] = ["+random", "+time"];

/** What the checks need to know about the packs and the catalogue of the build. */
export interface GuideEnv {
  /** Every operation of the catalogue of the build, core and packs, as `vocab:name`. */
  readonly knownOps: ReadonlySet<string>;
  /** The pack of each operation of a pack (core operations are absent). */
  readonly opPack: ReadonlyMap<string, string>;
  /** The effect labels of each operation. */
  readonly opEffects: ReadonlyMap<string, readonly string[]>;
  /** The guide's pack and the packs it requires, closed: the packs a stage may use besides core. */
  readonly allowedPacks: ReadonlySet<string>;
  /** The slugs of the guides of the pack. */
  readonly guides: ReadonlySet<string>;
}

/** The operations of a recipe, steps and `fl.*` calls, each once, in order of first use. */
export function recipeOps(recipe: unknown): string[] {
  return [...new Set([...opNames(recipe), ...flCalls(recipe)])];
}

/** The ids of the packs that the operations belong to, in id order. */
export function packsOfOps(ops: readonly string[], opPack: ReadonlyMap<string, string>): string[] {
  const found = new Set<string>();
  for (const op of ops) {
    const pack = opPack.get(op);
    if (pack !== undefined) found.add(pack);
  }
  return [...found].sort();
}

/** The packs that the pipelines of the stages need: the `packs` of guide.json, derived. */
export function derivePacks(g: GuideFiles, opPack: ReadonlyMap<string, string>): string[] {
  return packsOfOps(
    g.stages.flatMap((s) => recipeOps(s.recipe)),
    opPack,
  );
}

const where = (s: StageFiles): string => `stage ${s.n}`;

/** The packs and the operations of each stage: unknown operations, other packs, `packs`, effects. */
export function operationProblems(g: GuideFiles, env: GuideEnv): string[] {
  const out: string[] = [];
  for (const s of g.stages) {
    for (const op of recipeOps(s.recipe)) {
      if (!env.knownOps.has(op)) {
        out.push(`${where(s)}: the pipeline uses ${op}, which is not in the catalogue`);
        continue;
      }
      const pack = env.opPack.get(op);
      if (pack !== undefined && !env.allowedPacks.has(pack)) {
        out.push(
          `${where(s)}: ${op} belongs to the ${pack} pack, which is not core, not the pack of this guide and not a pack it requires`,
        );
      }
      const bad = (env.opEffects.get(op) ?? []).filter((e) => NONDETERMINISTIC.includes(e));
      if (bad.length > 0) {
        out.push(
          `${where(s)}: ${op} has the effects ${bad.join(", ")}, so the stage would not run the same each time`,
        );
      }
    }
  }
  const derived = derivePacks(g, env.opPack);
  if (JSON.stringify(derived) !== JSON.stringify(g.meta.packs)) {
    out.push(
      `guide.json: packs is ${JSON.stringify(g.meta.packs)} but the pipelines need ${JSON.stringify(derived)}`,
    );
  }
  if (!derived.includes(g.pack)) {
    out.push(`the guide uses no operation of its own pack, ${g.pack}`);
  }
  return out;
}

/** What `next` of a stage points to: a later stage, or a guide of the pack. */
export function nextProblems(g: GuideFiles, env: GuideEnv): string[] {
  const out: string[] = [];
  const count = g.stages.length;
  if (count > MAX_STAGES) out.push(`the guide has ${count} stages, at most ${MAX_STAGES}`);
  for (const s of g.stages) {
    for (const link of s.meta.next ?? []) {
      const stage = /^stage-(\d+)$/.exec(link.to);
      const guide = /^guide:(.+)$/.exec(link.to);
      if (stage !== null) {
        const m = Number(stage[1]);
        if (m > count || m < 1) {
          out.push(
            `${where(s)}: next ${link.to} is a stage that does not exist (the guide has ${count})`,
          );
        } else if (m <= s.n) {
          out.push(`${where(s)}: next ${link.to} is not a later stage: a guide never loops`);
        }
      } else if (guide !== null) {
        const slug = guide[1] as string;
        if (slug === g.slug) out.push(`${where(s)}: next ${link.to} is this guide`);
        else if (!env.guides.has(slug)) {
          out.push(`${where(s)}: next ${link.to} is not a guide of the ${g.pack} pack`);
        }
      } else {
        out.push(`${where(s)}: next "${link.to}" must be stage-M or guide:<slug>`);
      }
    }
  }
  return out;
}

/** The stages that no path from stage 1 reaches, through `next` and the implicit continuation. */
export function unreachableStages(g: GuideFiles): number[] {
  const count = g.stages.length;
  const seen = new Set<number>([1]);
  const queue = [1];
  while (queue.length > 0) {
    const n = queue.shift() as number;
    const next = g.stages[n - 1]?.meta.next;
    const to =
      next === undefined
        ? n < count
          ? [n + 1]
          : []
        : next.flatMap((l) => {
            const m = /^stage-(\d+)$/.exec(l.to)?.[1];
            return m === undefined || Number(m) <= n || Number(m) > count ? [] : [Number(m)];
          });
    for (const m of to) {
      if (!seen.has(m)) {
        seen.add(m);
        queue.push(m);
      }
    }
  }
  return g.stages.map((s) => s.n).filter((n) => !seen.has(n));
}

export function reachabilityProblems(g: GuideFiles): string[] {
  return unreachableStages(g).map(
    (n) => `stage ${n} cannot be reached from stage 1 through next or the continuation`,
  );
}

/** Every guide a `next` or the prose names as `guide:<slug>` must exist in the pack (the listing half of "reachable"). */
export function guideRefs(g: GuideFiles): string[] {
  return g.stages
    .flatMap((s) => (s.meta.next ?? []).map((l) => l.to))
    .flatMap((to) => (to.startsWith("guide:") ? [to.slice("guide:".length)] : []));
}

/** Markup that a page must not hold: the CSP of the app (UI.md section 4) refuses it and a page needs none of it. */
export const FORBIDDEN_MARKUP =
  /<script|<style|<iframe|<object|<embed|<img|<svg|<form|<input|<button|<select|<textarea|<link|<meta|<a[\s>]|\sstyle\s*=|\son[a-z]+\s*=|javascript:/i;

/** The prose rules: no script, style, handler, link, image or form, and no empty section. */
export function proseProblems(prose: Readonly<Record<string, string>>): string[] {
  const out: string[] = [];
  for (const [name, text] of Object.entries(prose)) {
    if (text.trim() === "") out.push(`prose.html: section ${name} is empty`);
    const hit = FORBIDDEN_MARKUP.exec(text);
    if (hit !== null) {
      out.push(
        `prose.html: section ${name} holds ${JSON.stringify(hit[0].trim())}, which prose may not hold`,
      );
    }
  }
  return out;
}

/** The size and the name of each input file of a stage. */
export function inputProblems(s: StageFiles): string[] {
  const out: string[] = [];
  const files: { meta: InputMeta; bytes: Uint8Array | null }[] = [
    ...(s.meta.input === undefined ? [] : [{ meta: s.meta.input, bytes: s.input }]),
    ...s.meta.tabs.map((t, i) => ({ meta: t as InputMeta, bytes: s.tabs[i]?.bytes ?? null })),
  ];
  for (const f of files) {
    if (/\.log$/i.test(f.meta.file)) {
      out.push(`${where(s)}: ${f.meta.file}: a .log file is dropped by .gitignore; name it .txt`);
    }
    if (f.bytes !== null && f.bytes.length > MAX_INPUT_BYTES) {
      out.push(
        `${where(s)}: ${f.meta.file} is ${f.bytes.length} bytes, over ${MAX_INPUT_BYTES}: cut the sample`,
      );
    }
  }
  return out;
}

/** The link of a stage must be short enough to paste. */
export function linkProblems(s: StageFiles, fragment: string): string[] {
  return fragment.length > MAX_LINK_CHARS
    ? [
        `${where(s)}: the link is ${fragment.length} characters, over ${MAX_LINK_CHARS}: cut the sample`,
      ]
    : [];
}

// ---------------------------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------------------------

const NUMBER = /(?<![A-Za-z0-9_.])\d+(?:\.\d+)?(?![A-Za-z0-9_])/g;

/** The numbers in a text: digits with an optional decimal part, not inside a word or a longer number. */
export function rawNumbersIn(text: string): string[] {
  return [...text.matchAll(NUMBER)].map((m) => m[0]);
}

/**
 * What names a thing and is not a figure the result must show (UI.md section 8.4): a name with a number joined to its
 * letters (`UTF-16`, `SHA-256`, `AES-128-CBC`, `SM4`, `x86-64`), a number after `#` (`UTS #39`), a code point (`U+200B`),
 * an exponent (`x^8`), a standard's number (`ISO 7064`, `ISO/IEC 7064:2003`, `RFC 4648`) and a version with two or more
 * dots (`16.0.0`).
 */
const LABELS: readonly RegExp[] = [
  /(?<![A-Za-z0-9_])[A-Za-z]+[-\u2010\u2011]?\d+(?:[-\u2010\u2011/]\d+)*/g,
  /(?<![A-Za-z0-9_])(?:ISO|IEC|RFC|FIPS|NIST|BIP|ANSI|DIN|GOST|ECMA|IEEE|UTS|UAX|UTR|PKCS|ITU-T)(?:\/(?:IEC|IEEE))?[ \u00a0]+(?:No\.?[ \u00a0]*)?\d+(?:[-:]\d+)*/g,
  /(?<![A-Za-z0-9_])U\+[0-9A-Fa-f]+/g,
  /#\d+/g,
  /\d*\^\d+/g,
  /\d+(?:\.\d+){2,}/g,
];

/** The figures of a text: its numbers, except those that are part of a name or label (see `LABELS`). */
export function numbersIn(text: string): string[] {
  let t = text;
  for (const re of LABELS) t = t.replace(re, " ");
  return rawNumbersIn(t);
}

/** The plain text of some prose: the tags go and so do the entities of the formatter's escapes. */
export const plainText = (html: string): string =>
  html.replace(/<[^>]*>/g, " ").replace(/&#?\w+;/g, " ");

function valueNumbers(v: unknown, out: Set<number>): void {
  if (typeof v === "number") out.add(v);
  else if (typeof v === "string") for (const n of rawNumbersIn(v)) out.add(Number(n));
  else if (Array.isArray(v)) for (const x of v) valueNumbers(x, out);
  else if (v !== null && typeof v === "object") {
    for (const x of Object.values(v)) valueNumbers(x, out);
  }
}

const decoder = new TextDecoder("utf-8", { fatal: false });

/** The sizes of an input as the page states them: its bytes, characters and lines, and the shown limit. */
function sizes(bytes: Uint8Array | null, meta: InputMeta | undefined, out: Set<number>): void {
  if (bytes === null) return;
  out.add(bytes.length);
  const text = decoder.decode(bytes);
  out.add([...text].length);
  out.add(text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n").length);
  if (meta?.limit !== undefined) out.add(meta.limit);
}

/** Every number a stage shows: its result, the parameters of its pipeline, and the sizes of its inputs. */
export function shownNumbers(s: StageFiles, result: ResultFile | null = s.result): Set<number> {
  const out = new Set<number>();
  valueNumbers((s.recipe as { steps?: unknown } | null)?.steps, out);
  if (result?.kind === "table") {
    valueNumbers(
      result.columns.map((c) => c.name),
      out,
    );
    valueNumbers(result.rows, out);
    out.add(result.rows.length);
    out.add(result.columns.length);
  } else if (result?.kind === "bytes" && result.text !== null) {
    valueNumbers(result.text, out);
  } else if (result?.kind === "value") {
    valueNumbers(result.text, out);
  }
  sizes(s.input, s.meta.input, out);
  for (const [i, t] of s.tabs.entries()) sizes(t.bytes, s.meta.tabs[i], out);
  return out;
}

/** The numbers of a text that are not single digits and are not in `shown`. */
export function unshownNumbers(text: string, shown: ReadonlySet<number>): string[] {
  return numbersIn(text).filter((n) => !/^\d$/.test(n) && !shown.has(Number(n)));
}

/** The numbers of the prose, the questions, the captions and the `when` lines that no result, parameter or input size shows. */
export function numberProblems(g: GuideFiles): string[] {
  const out: string[] = [];
  const all = new Set<number>();
  for (const s of g.stages) for (const n of shownNumbers(s)) all.add(n);
  const note = (label: string, text: string, shown: ReadonlySet<number>): void => {
    for (const n of unshownNumbers(plainText(text), shown)) {
      out.push(`${label}: the number ${n} is not in what the stage shows`);
    }
  };
  note("intro", g.prose["intro"] ?? "", all);
  note("summary", g.meta.summary, all);
  for (const s of g.stages) {
    const shown = shownNumbers(s);
    const label = where(s);
    note(`${label} question`, s.meta.question, shown);
    for (const part of ["question", "read", "decide"]) {
      note(`${label} ${part}`, g.prose[`stage-${s.n}:${part}`] ?? "", shown);
    }
    note(`${label} caption`, s.meta.result.caption, shown);
    for (const c of [s.meta.input?.caption, ...s.meta.tabs.map((t) => t.caption)]) {
      if (c !== undefined) note(`${label} input caption`, c, shown);
    }
    for (const l of s.meta.next ?? []) note(`${label} next`, l.when, shown);
  }
  return out;
}

/** All the checks that need no run and no file but the guide's own. */
export function guideProblems(g: GuideFiles, env: GuideEnv): string[] {
  return [
    ...operationProblems(g, env),
    ...nextProblems(g, env),
    ...reachabilityProblems(g),
    ...proseProblems(g.prose),
    ...g.stages.flatMap(inputProblems),
    ...numberProblems(g),
  ];
}

// ---------------------------------------------------------------------------------------------
// The link
// ---------------------------------------------------------------------------------------------

/** The recipe, input and tabs of a stage, as the link carries them. */
export function stageSources(s: StageFiles): ExampleSources {
  return { recipe: s.recipe as Recipe, input: s.input, tabs: s.tabs };
}
