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
// "Used in guides" in the operation help dialog (UI.md section 8.4 (b)): the guides and stages that use an
// operation, read from one file, /packs/used-in.json, which the build of the pack pages writes.
//
// The file is fetched, never imported: it is fetched the first time any operation's help opens, once per
// page, and kept in memory. Nothing in it is trusted. `parseUsedIn` checks every piece and builds the path of
// each link itself from the checked pieces, so a damaged or hostile file can add no link to anywhere but a
// stage of a guide on this site. A file that fails, or has no entry for an operation, adds nothing to the
// dialog.

/** Where the build writes the file, relative to the site root. */
export const USED_IN_URL = "/packs/used-in.json";

/** The most entries the dialog lists for one operation. */
export const USED_IN_LIMIT = 5;

const MAX_TITLE = 200;
const MAX_QUESTION = 300;
const MAX_STAGE = 99;
const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const MAX_SLUG = 64;

/** One stage of one guide that uses an operation, checked. `path` is made here, never read. */
export interface UsedInEntry {
  readonly pack: string;
  readonly guide: string;
  readonly title: string;
  readonly stage: number;
  readonly question: string;
  /** `/packs/<pack>/guides/<guide>/#stage-<stage>`. */
  readonly path: string;
}

/** The checked file: entries by qualified operation name. */
export type UsedIn = ReadonlyMap<string, readonly UsedInEntry[]>;

function slug(x: unknown): x is string {
  return typeof x === "string" && x.length <= MAX_SLUG && SLUG.test(x);
}

function text(x: unknown, max: number): x is string {
  return typeof x === "string" && x.trim().length > 0 && x.length <= max;
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

function parseEntry(raw: unknown): UsedInEntry | null {
  if (!isRecord(raw)) return null;
  const { pack, guide, title, stage, question } = raw;
  if (!slug(pack) || !slug(guide)) return null;
  if (typeof stage !== "number" || !Number.isInteger(stage) || stage < 1 || stage > MAX_STAGE) {
    return null;
  }
  if (!text(title, MAX_TITLE) || !text(question, MAX_QUESTION)) return null;
  return {
    pack,
    guide,
    title,
    stage,
    question,
    path: `/packs/${pack}/guides/${guide}/#stage-${stage}`,
  };
}

/**
 * The file as read from the network, checked. A file that is not version 1 is refused whole (null). Inside
 * a good file an entry that fails a check is dropped and the rest are kept.
 */
export function parseUsedIn(raw: unknown): UsedIn | null {
  if (!isRecord(raw) || raw["v"] !== 1 || !isRecord(raw["ops"])) return null;
  const out = new Map<string, readonly UsedInEntry[]>();
  for (const [qname, list] of Object.entries(raw["ops"])) {
    if (!Array.isArray(list)) continue;
    const entries = list.flatMap((e) => {
      const entry = parseEntry(e);
      return entry === null ? [] : [entry];
    });
    if (entries.length > 0) out.set(qname, entries);
  }
  return out;
}

/** What to show for one operation: at most `USED_IN_LIMIT` entries, in the file's order. */
export function usedInFor(index: UsedIn | null, qname: string): readonly UsedInEntry[] {
  return index?.get(qname)?.slice(0, USED_IN_LIMIT) ?? [];
}

export interface UsedInLoader {
  /** The file once it has loaded, else null. */
  readonly cached: () => UsedIn | null;
  /**
   * Fetches the file the first time, and returns the same promise after. A fetch that fails (network, HTTP
   * error, bad JSON, a refused file) resolves to null and is forgotten, so the next opening of a help dialog
   * tries once more: the file is a few kilobytes, and a failure is most often a moment's loss of the network.
   */
  readonly load: () => Promise<UsedIn | null>;
}

/** A loader over `fetchFn`; the app has one (`usedInLoader`), tests make their own. */
export function createUsedInLoader(fetchFn: typeof fetch = (...a) => fetch(...a)): UsedInLoader {
  let done: UsedIn | null = null;
  let pending: Promise<UsedIn | null> | null = null;
  return {
    cached: () => done,
    load: () => {
      if (done !== null) return Promise.resolve(done);
      if (pending === null) {
        const run = (async () => {
          try {
            const res = await fetchFn(USED_IN_URL);
            if (!res.ok) return null;
            done = parseUsedIn(await res.json());
            return done;
          } catch {
            return null;
          }
        })();
        const p: Promise<UsedIn | null> = run.finally(() => {
          if (pending === p) pending = null;
        });
        pending = p;
      }
      return pending;
    },
  };
}

export const usedInLoader: UsedInLoader = createUsedInLoader();
