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
 * The pack states and the enabled set (PACKS.md sections 4.1, 5.3 and 7.3). Pure: the build's registry, the stored
 * document and the failures of this session go in, the status of every pack and the enabled set come out.
 */
import type { CatalogueOptionView, PackIndex } from "@forge/recipe";
import type { PackStatus } from "../state/types.js";
import type { PackRecord, PacksDoc } from "./store.js";

/** The part of the build's `PackInfo` that the states depend on (the generated registry is a superset). */
export interface PackFacts {
  readonly id: string;
  readonly version: string;
  readonly channel: "stable" | "internal";
  readonly requires: readonly string[];
  readonly vocabularies: readonly { readonly name: string; readonly internal: boolean }[];
  /** The kinds of the pack; only the tagged-literal `tag` is read here (closure loading, PACKS.md section 4.4). */
  readonly kinds?: readonly {
    readonly name: string;
    readonly viewer: boolean;
    readonly paramHelper: boolean;
    readonly tag?: string;
  }[];
  /** The pipeline options the pack declares (RECIPES.md section 3.1). */
  readonly options?: readonly {
    readonly key: string;
    readonly type: "choice" | "toggle";
    readonly choices?: readonly string[];
    readonly default: string | boolean;
  }[];
  readonly capabilities: {
    readonly effects: readonly string[];
    readonly csp: Readonly<Record<string, readonly string[]>>;
  };
}

/** What a build offers for a grant: the labels and CSP sources its manifest requests. */
export function offeredGrant(pack: PackFacts): PackRecord["granted"] {
  const csp: Record<string, string[]> = {};
  for (const [directive, sources] of Object.entries(pack.capabilities.csp)) {
    csp[directive] = [...sources];
  }
  return { effects: [...pack.capabilities.effects], csp };
}

/** The capabilities this build requests that the stored grant does not cover (PK12). Empty when it covers them. */
export function grantGap(
  pack: PackFacts,
  granted: PackRecord["granted"],
): { readonly effects: readonly string[]; readonly csp: readonly string[] } {
  const effects = pack.capabilities.effects.filter((e) => !granted.effects.includes(e));
  const csp: string[] = [];
  for (const [directive, sources] of Object.entries(pack.capabilities.csp)) {
    for (const source of sources) {
      if (!(granted.csp[directive] ?? []).includes(source)) csp.push(`${directive} ${source}`);
    }
  }
  return { effects, csp };
}

export interface Resolved {
  readonly status: Readonly<Record<string, PackStatus>>;
  /** The enabled set: packs in state `on`, in dependency order (a pack after the packs it requires). */
  readonly enabled: readonly string[];
}

export interface ResolveInput {
  readonly packs: readonly PackFacts[];
  readonly doc: PacksDoc;
  /** Ids whose load failed this session (or whose earlier load never finished). */
  readonly failed: ReadonlySet<string>;
  /** Ids whose load is in progress. */
  readonly loading?: ReadonlySet<string>;
}

/** The state of every pack of the build and of every id that the store holds a record of (section 7.3). */
export function resolvePacks(input: ResolveInput): Resolved {
  const byId = new Map(input.packs.map((p) => [p.id, p]));
  const status: Record<string, PackStatus> = {};
  // Candidates: enabled in the store, granted what this build asks, not failed.
  const candidates = new Set<string>();
  for (const pack of input.packs) {
    const record = input.doc.packs[pack.id];
    if (input.failed.has(pack.id)) {
      status[pack.id] = "failed";
    } else if (record === undefined || !record.enabled) {
      status[pack.id] = "off";
    } else {
      const gap = grantGap(pack, record.granted);
      if (gap.effects.length > 0 || gap.csp.length > 0) status[pack.id] = "needs-review";
      else candidates.add(pack.id);
    }
  }
  for (const id of Object.keys(input.doc.packs)) {
    if (!byId.has(id)) status[id] = "unavailable";
  }
  // Blocked: a required pack is not on. Removing one can block another, so repeat until nothing changes.
  const on = new Set(candidates);
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of [...on]) {
      const pack = byId.get(id) as PackFacts;
      if (pack.requires.some((r) => !on.has(r))) {
        on.delete(id);
        status[id] = "blocked";
        changed = true;
      }
    }
  }
  for (const id of on) status[id] = "on";
  for (const id of input.loading ?? []) if (byId.has(id)) status[id] = "loading";
  return { status, enabled: dependencyOrder(input.packs, on) };
}

/** The ids of `on`, each after the packs it requires. */
export function dependencyOrder(
  packs: readonly PackFacts[],
  ids: ReadonlySet<string>,
): readonly string[] {
  const byId = new Map(packs.map((p) => [p.id, p]));
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string): void => {
    if (seen.has(id) || !ids.has(id)) return;
    seen.add(id);
    for (const r of byId.get(id)?.requires ?? []) visit(r);
    out.push(id);
  };
  for (const pack of packs) visit(pack.id);
  return out;
}

/** `id` and every pack it requires, directly or not, that is in the build, in dependency order. */
export function requiredClosure(packs: readonly PackFacts[], id: string): readonly string[] {
  const byId = new Map(packs.map((p) => [p.id, p]));
  const wanted = new Set<string>();
  const visit = (x: string): void => {
    if (wanted.has(x) || !byId.has(x)) return;
    wanted.add(x);
    for (const r of (byId.get(x) as PackFacts).requires) visit(r);
  };
  visit(id);
  return dependencyOrder(packs, wanted);
}

/** `id` and every pack that requires it, directly or not (what turning `id` off takes with it). */
export function dependentsClosure(packs: readonly PackFacts[], id: string): readonly string[] {
  const out = new Set<string>([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const pack of packs) {
      if (!out.has(pack.id) && pack.requires.some((r) => out.has(r))) {
        out.add(pack.id);
        changed = true;
      }
    }
  }
  return dependencyOrder(packs, out);
}

/**
 * The index of PACKS.md section 5.3: every non-internal vocabulary of every pack of this build, and the enabled ids
 * (which exclude packs in `needs-review`, `failed` and `blocked`).
 */
export function createPackIndex(
  packs: readonly PackFacts[],
  enabled: ReadonlySet<string>,
): PackIndex {
  const vocabs = new Map<string, string>();
  const options = new Map<string, string>();
  const optionDecls: CatalogueOptionView[] = [];
  const tags = new Map<string, string>();
  for (const pack of packs) {
    for (const v of pack.vocabularies) if (!v.internal) vocabs.set(v.name, pack.id);
    for (const o of pack.options ?? []) {
      options.set(o.key, pack.id);
      optionDecls.push({
        key: o.key,
        pack: pack.id,
        type: o.type,
        ...(o.choices === undefined ? {} : { choices: o.choices }),
        default: o.default,
      });
    }
    for (const k of pack.kinds ?? []) if (k.tag !== undefined) tags.set(k.tag, pack.id);
  }
  return { vocabs, enabled, options, optionDecls, tags };
}
