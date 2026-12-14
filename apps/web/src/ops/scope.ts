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
// Search scope (UI.md section 2.3, T45): which sources an operation search covers. Pure: no DOM, no store, no import
// from `src/packs/**`, so the static reference site can use it as well.
//
// A source is "core" or the id of a pack. A scope is one of three kinds: the sources that are turned on (core and the
// enabled packs; the default), every source of the build, or a chosen set. A `pack:<id>` word in the query overrides the
// scope for that search and is removed from the text that is scored.

/** The source id of the operations that belong to no pack. */
export const CORE = "core";

export type Scope =
  | { readonly kind: "enabled" }
  | { readonly kind: "all" }
  | { readonly kind: "some"; readonly sources: readonly string[] };

/** What the app starts with: core and the packs that are turned on. */
export const DEFAULT_SCOPE: Scope = { kind: "enabled" };

/** An operation tagged with the source it comes from. */
export interface Sourced<T> {
  readonly op: T;
  readonly source: string;
}

export interface ParsedQuery {
  /** The query without its `pack:` words, white space between the remaining words collapsed. */
  readonly text: string;
  /** The sources the `pack:` words name, lower case, once each, in order. Empty when there are none. */
  readonly sources: readonly string[];
  /** The ids among them that the build does not have. */
  readonly unknown: readonly string[];
}

const PACK_WORD = /^pack:(.*)$/iu;

/**
 * Splits `pack:<id>` words (any case; `pack:core` names core) from the text. An id that is not in `known` (and is not
 * core) is kept in `sources` so that the search covers nothing for it, and is listed in `unknown` so the pane can say so.
 */
export function parseQuery(query: string, known: readonly string[]): ParsedQuery {
  const sources: string[] = [];
  const unknown: string[] = [];
  const rest: string[] = [];
  for (const word of query.split(/\s+/u)) {
    if (word === "") continue;
    const m = PACK_WORD.exec(word);
    const id = m === null ? "" : (m[1] ?? "").toLowerCase();
    if (m === null || id === "") {
      rest.push(word);
      continue;
    }
    if (sources.includes(id)) continue;
    sources.push(id);
    if (id !== CORE && !known.includes(id)) unknown.push(id);
  }
  return { text: rest.join(" "), sources, unknown };
}

/**
 * The sources a search covers: those the query names if it names any, else those of the scope. `enabled` are the pack
 * ids that are turned on and `all` every pack id of the build (core is always added where the scope has it).
 */
export function sourcesFor(
  scope: Scope,
  parsed: Pick<ParsedQuery, "sources">,
  enabled: readonly string[],
  all: readonly string[],
): ReadonlySet<string> {
  if (parsed.sources.length > 0) return new Set(parsed.sources);
  switch (scope.kind) {
    case "enabled":
      return new Set([CORE, ...enabled]);
    case "all":
      return new Set([CORE, ...all]);
    case "some":
      return new Set(scope.sources);
  }
}

/** The items whose source is in `sources`, in their order. */
export function filterBySources<T>(
  items: readonly Sourced<T>[],
  sources: ReadonlySet<string>,
): Sourced<T>[] {
  return items.filter((i) => sources.has(i.source));
}

/** The packs in `sources` that are not in `enabled`: the ones whose operations must come from outside the catalogue. */
export function offSources(
  sources: ReadonlySet<string>,
  enabled: readonly string[],
  all: readonly string[],
): string[] {
  return all.filter((id) => sources.has(id) && !enabled.includes(id));
}

/** Adds or removes one source of a chosen set; the order of `all` is kept so equal choices are equal. */
export function toggleSource(scope: Scope, source: string, all: readonly string[]): Scope {
  const now = new Set(scope.kind === "some" ? scope.sources : []);
  if (now.has(source)) now.delete(source);
  else now.add(source);
  return { kind: "some", sources: [CORE, ...all].filter((id) => now.has(id)) };
}

/** The short name of a scope, for the control and for the announcement. `nameOf` gives a pack's display name. */
export function scopeLabel(scope: Scope, nameOf: (id: string) => string): string {
  switch (scope.kind) {
    case "enabled":
      return "Turned on";
    case "all":
      return "All packs";
    case "some": {
      const names = scope.sources.map((id) => (id === CORE ? "Core" : nameOf(id)));
      if (names.length === 0) return "Nothing chosen";
      return names.length <= 2 ? names.join(", ") : `${names.length} sources`;
    }
  }
}

/** "in the Machines pack": what a result from a pack that is off says. */
export function offPackNote(name: string): string {
  return `in the ${name} pack`;
}

/** A scope read from storage, checked; anything unexpected is the default. Ids the build does not have are dropped. */
export function sanitiseScope(raw: unknown, known: readonly string[]): Scope {
  if (typeof raw !== "object" || raw === null) return DEFAULT_SCOPE;
  const r = raw as { kind?: unknown; sources?: unknown };
  if (r.kind === "all") return { kind: "all" };
  if (r.kind === "some" && Array.isArray(r.sources)) {
    const sources = [CORE, ...known].filter((id) => (r.sources as unknown[]).includes(id));
    return { kind: "some", sources };
  }
  return DEFAULT_SCOPE;
}
