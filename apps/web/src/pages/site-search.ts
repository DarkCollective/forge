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
// The search of the reference site (UI.md section 8.2): the search index the build writes (dist/ops/search-index.json)
// and the pure logic that runs a query over it with the same scope rules and scoring as the app's Operations pane
// (`ops/scope.ts`, `ops/search.ts`). No DOM and no storage here, so it is unit tested; the page script
// (pages/shared/site-search.ts) only reads the browser and draws. Only the two pure modules of the app are imported, so
// nothing of the app, the store or Lit enters the page's script.
import { filterBySources, parseQuery, sanitiseScope, sourcesFor } from "../ops/scope.js";
import type { Scope, Sourced } from "../ops/scope.js";
import { searchOps } from "../ops/search.js";
import type { SearchableOp } from "../ops/search.js";

/** One operation of the index. The scorer's fields are the ones it reads, so an entry is searched as it is. */
export interface SiteOp extends SearchableOp {
  /** The page of the operation: /ops/<vocab>/<name>/. */
  readonly path: string;
  /** "core", or the id of the pack the operation belongs to. */
  readonly source: string;
}

export interface SiteIndexPack {
  readonly id: string;
  readonly name: string;
}

/** One stage of a guide in the index: its number and its question. */
export interface SiteGuideStage {
  readonly n: number;
  readonly question: string;
}

/** One guide of the index (UI.md section 8.4 (c)). */
export interface SiteGuide {
  /** The page of the guide: /packs/<id>/guides/<slug>/. */
  readonly path: string;
  /** The id of the pack the guide belongs to. */
  readonly pack: string;
  readonly title: string;
  readonly summary: string;
  readonly stages: readonly SiteGuideStage[];
}

export interface SearchIndex {
  /** 1: no guides; 2: with guides. A version 1 file is read with `guides` empty. */
  readonly v: 1 | 2;
  /** The stable packs of the build, in id order. */
  readonly packs: readonly SiteIndexPack[];
  /** Every operation of core and of those packs, in qualified-name order. `doc` is the line the index page shows. */
  readonly ops: readonly SiteOp[];
  /** The guides of the stable packs, in pack and page order. */
  readonly guides: readonly SiteGuide[];
}

/** Where the build writes the index, relative to the site root. */
export const SEARCH_INDEX_URL = "/ops/search-index.json";

/** The most results a text search lists. */
export const RESULT_LIMIT = 100;

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);

const isText = (x: unknown): x is string => typeof x === "string";

function parseOp(x: unknown): SiteOp | null {
  if (!isRecord(x)) return null;
  const { qname, name, aliases, category, doc, path, source } = x;
  if (!isText(qname) || !isText(name) || !isText(doc) || !isText(path) || !isText(source))
    return null;
  if (category !== null && !isText(category)) return null;
  if (!Array.isArray(aliases) || !aliases.every(isText)) return null;
  // A result's link must stay on the site's own operation pages, whatever the file says.
  if (!/^\/ops\/[^/]+\/[^/]+\/$/u.test(path)) return null;
  return { qname, name, aliases, category, doc, path, source };
}

/** The path of a guide: /packs/<id>/guides/<slug>/, with an id and a slug of lower case letters, digits and hyphens. */
const GUIDE_PATH = /^\/packs\/([a-z0-9][a-z0-9-]*)\/guides\/([a-z0-9]+(?:-[a-z0-9]+)*)\/$/u;

function parseGuide(x: unknown): SiteGuide | null {
  if (!isRecord(x)) return null;
  const { path, pack, title, summary, stages } = x;
  if (!isText(path) || !isText(pack) || !isText(title) || !isText(summary)) return null;
  // A result's link must stay on the guide pages of the pack it names, whatever the file says.
  const match = GUIDE_PATH.exec(path);
  if (match === null || match[1] !== pack) return null;
  if (!Array.isArray(stages)) return null;
  const out: SiteGuideStage[] = [];
  for (const st of stages as unknown[]) {
    if (!isRecord(st) || !isText(st.question)) return null;
    const n = st.n;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 99) return null;
    out.push({ n, question: st.question });
  }
  return { path, pack, title, summary, stages: out };
}

/** An index read from the network, checked. Anything unexpected is null (the page then offers the full list). */
export function parseIndex(raw: unknown): SearchIndex | null {
  if (!isRecord(raw) || (raw.v !== 1 && raw.v !== 2) || !Array.isArray(raw.packs)) return null;
  if (!Array.isArray(raw.ops)) return null;
  if (raw.v === 2 && !Array.isArray(raw.guides)) return null;
  const packs: SiteIndexPack[] = [];
  for (const p of raw.packs as unknown[]) {
    if (!isRecord(p) || !isText(p.id) || !isText(p.name)) return null;
    packs.push({ id: p.id, name: p.name });
  }
  const ops: SiteOp[] = [];
  for (const o of raw.ops as unknown[]) {
    const op = parseOp(o);
    if (op === null) return null;
    ops.push(op);
  }
  const guides: SiteGuide[] = [];
  if (raw.v === 2) {
    for (const g of raw.guides as unknown[]) {
      const guide = parseGuide(g);
      if (guide === null) return null;
      guides.push(guide);
    }
  }
  return { v: raw.v, packs, ops, guides };
}

/** What the site starts with: core and every stable pack. */
export const SITE_DEFAULT_SCOPE: Scope = { kind: "all" };

export interface SiteSearch {
  /** `idle`: nothing to search for; `list`: only `pack:` words, so every op of those sources; `search`: scored. */
  readonly mode: "idle" | "list" | "search";
  readonly results: readonly SiteOp[];
  /** The guides that match, in index order, each with the stages whose question matched. */
  readonly guides: readonly GuideHit[];
  /** The ids a `pack:` word names that the build does not have. */
  readonly unknown: readonly string[];
  /** True when a `pack:` word overrode the scope. */
  readonly overridden: boolean;
  /** True when more matched than are listed. */
  readonly cut: boolean;
}

function byQname(a: SiteOp, b: SiteOp): number {
  return a.qname < b.qname ? -1 : a.qname > b.qname ? 1 : 0;
}

/** A guide that matched, and the stages whose question holds every word of the query. */
export interface GuideHit {
  readonly guide: SiteGuide;
  readonly stages: readonly SiteGuideStage[];
}

/** The words of a text query, case folded. */
const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/\s+/u)
    .filter((w) => w !== "");

/**
 * The guides that a query finds: every word of the query must occur, case folded, in the title, the summary or the questions of
 * the guide together. A stage is listed when its own question holds every word. A query with no text lists every guide.
 */
export function searchGuides(guides: readonly SiteGuide[], text: string): GuideHit[] {
  const words = wordsOf(text);
  const has = (haystack: string): boolean => {
    const lower = haystack.toLowerCase();
    return words.every((w) => lower.includes(w));
  };
  const hits: GuideHit[] = [];
  for (const guide of guides) {
    const all = [guide.title, guide.summary, ...guide.stages.map((s) => s.question)].join("\n");
    if (!has(all)) continue;
    hits.push({
      guide,
      stages: words.length === 0 ? [] : guide.stages.filter((s) => has(s.question)),
    });
  }
  return hits;
}

/**
 * Runs a query over the index. `enabled` are the ids of the packs this browser has turned on (empty when unknown). A
 * `pack:` word overrides the scope; a query of only `pack:` words lists every operation of those sources.
 */
export function runSearch(
  index: SearchIndex,
  query: string,
  scope: Scope,
  enabled: readonly string[],
): SiteSearch {
  const ids = index.packs.map((p) => p.id);
  const parsed = parseQuery(query, ids);
  const overridden = parsed.sources.length > 0;
  const idle: SiteSearch = {
    mode: "idle",
    results: [],
    guides: [],
    unknown: parsed.unknown,
    overridden,
    cut: false,
  };
  const text = parsed.text.trim();
  if (text === "" && !overridden) return idle;
  const sources = sourcesFor(scope, parsed, enabled, ids);
  const pool: Sourced<SiteOp>[] = index.ops.map((op) => ({ op, source: op.source }));
  const ops = filterBySources(pool, sources).map((s) => s.op);
  const guidePool: Sourced<SiteGuide>[] = index.guides.map((op) => ({ op, source: op.pack }));
  const guides = searchGuides(
    filterBySources(guidePool, sources).map((s) => s.op),
    text,
  );
  const shown = guides.slice(0, RESULT_LIMIT);
  if (text === "") {
    return { ...idle, mode: "list", results: ops.slice().sort(byQname), guides: shown };
  }
  const all = searchOps(ops, text, ops.length);
  return {
    ...idle,
    mode: "search",
    results: all.slice(0, RESULT_LIMIT),
    guides: shown,
    cut: all.length > RESULT_LIMIT || guides.length > RESULT_LIMIT,
  };
}

/** "in the Cipher machines pack" is `offPackNote` (ops/scope.ts); a core op has no note. */
export function packNameOf(index: SearchIndex, id: string): string {
  return index.packs.find((p) => p.id === id)?.name ?? id;
}

/** The ids of the packs that are turned on, from the app's stored document (`packs` key of the `kv` store). */
export function enabledFromDoc(raw: unknown, known: readonly string[]): string[] {
  if (!isRecord(raw) || raw.v !== 1 || !isRecord(raw.packs)) return [];
  const out: string[] = [];
  for (const id of known) {
    if (!Object.prototype.hasOwnProperty.call(raw.packs, id)) continue;
    const record = raw.packs[id];
    if (isRecord(record) && record.enabled === true) out.push(id);
  }
  return out;
}

/**
 * The scope kept in localStorage, checked. The site's default is "All packs"; "Turned on" is kept only when the browser can
 * say which packs are on (`canEnabled`).
 */
export function loadSiteScope(
  text: string | null,
  known: readonly string[],
  canEnabled: boolean,
): Scope {
  if (text === null) return SITE_DEFAULT_SCOPE;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return SITE_DEFAULT_SCOPE;
  }
  if (!isRecord(raw)) return SITE_DEFAULT_SCOPE;
  if (raw.kind === "enabled") return canEnabled ? { kind: "enabled" } : SITE_DEFAULT_SCOPE;
  if (raw.kind === "some") return sanitiseScope(raw, known);
  return SITE_DEFAULT_SCOPE;
}
