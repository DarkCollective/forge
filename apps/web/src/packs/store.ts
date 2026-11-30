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
 * The store of the enabled packs (PACKS.md section 7.1): one document under the key `packs` of the `kv` store. Nothing
 * read from storage is used unchecked (UI.md section 4 rule 6): a record that fails validation is dropped, and a
 * document that fails it is empty.
 */
import { getKv, setKv } from "../persist/db.js";
import type { Database } from "../persist/db.js";

export const PACKS_KEY = "packs";
export const MAX_RECORDS = 64;

export interface PackRecord {
  readonly enabled: boolean;
  /** The pack version the grant was given for. */
  readonly version: string;
  readonly granted: {
    readonly effects: readonly string[];
    readonly csp: Readonly<Record<string, readonly string[]>>;
  };
  /** A timestamp for display. */
  readonly at: number;
}

export interface PacksDoc {
  readonly v: 1;
  readonly packs: Readonly<Record<string, PackRecord>>;
  /** The id of a pack whose load was in progress (section 8.4), or null. */
  readonly pending: string | null;
}

export const EMPTY_DOC: PacksDoc = Object.freeze({ v: 1, packs: Object.freeze({}), pending: null });

const ID_RE = /^[a-z][a-z0-9-]{0,31}$/;

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

function stringList(x: unknown): string[] | null {
  if (!Array.isArray(x) || x.length > 32) return null;
  return x.every((e) => typeof e === "string" && e.length <= 64) ? (x as string[]) : null;
}

function parseRecord(x: unknown): PackRecord | null {
  if (!isRecord(x) || typeof x.enabled !== "boolean") return null;
  if (typeof x.version !== "string" || x.version.length > 64) return null;
  if (typeof x.at !== "number" || !Number.isFinite(x.at)) return null;
  const granted = x.granted;
  if (!isRecord(granted)) return null;
  const effects = stringList(granted.effects);
  if (effects === null || !isRecord(granted.csp)) return null;
  const csp: Record<string, string[]> = {};
  for (const [directive, sources] of Object.entries(granted.csp)) {
    const list = stringList(sources);
    if (list === null || directive.length > 32) return null;
    csp[directive] = list;
  }
  return { enabled: x.enabled, version: x.version, granted: { effects, csp }, at: x.at };
}

/** A document read from storage, checked. Records that fail are dropped; a bad document is the empty one. */
export function parseDoc(raw: unknown): PacksDoc {
  if (!isRecord(raw) || raw.v !== 1 || !isRecord(raw.packs)) return EMPTY_DOC;
  const packs: Record<string, PackRecord> = {};
  for (const [id, value] of Object.entries(raw.packs)) {
    if (Object.keys(packs).length >= MAX_RECORDS) break;
    if (!ID_RE.test(id)) continue;
    const record = parseRecord(value);
    if (record !== null) packs[id] = record;
  }
  const pending = typeof raw.pending === "string" && ID_RE.test(raw.pending) ? raw.pending : null;
  return { v: 1, packs, pending };
}

export async function loadDoc(db: Database): Promise<PacksDoc> {
  try {
    return parseDoc(await getKv<unknown>(db, PACKS_KEY));
  } catch {
    return EMPTY_DOC;
  }
}

/** One `put`, so the write is atomic. */
export function saveDoc(db: Database, doc: PacksDoc): Promise<void> {
  return setKv(db, PACKS_KEY, doc);
}
