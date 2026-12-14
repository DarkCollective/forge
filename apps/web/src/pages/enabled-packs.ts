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
// Which packs this browser has turned on, for the reference site's "Turned on" scope (UI.md section 8.2). The app keeps
// that in IndexedDB, database `forge`, store `kv`, key `packs` (persist/db.ts, packs/store.ts). This reads it and never
// writes: no version is asked for, so nothing is created or upgraded, and a database that does not exist is not made
// (the upgrade the open would start is aborted). The factory is passed in so the tests need no browser.
import { enabledFromDoc } from "./site-search.js";

const DB_NAME = "forge";
const KV = "kv";
const PACKS_KEY = "packs";

/** The part of an `IDBFactory` the reader uses. */
export interface IdbLike {
  open(name: string): IDBOpenDBRequest;
}

/**
 * The ids (of `known`) of the packs that are turned on, or null when the browser cannot say: no IndexedDB, or opening or
 * reading failed. A browser that never ran the app, a missing store or record and a garbled record all mean "none on" ([]).
 */
export function readEnabledPacks(
  factory: IdbLike | undefined,
  known: readonly string[],
): Promise<string[] | null> {
  if (factory === undefined) return Promise.resolve(null);
  return new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(DB_NAME);
    } catch {
      resolve(null);
      return;
    }
    let created = false;
    request.onupgradeneeded = () => {
      // The database does not exist: leave it that way.
      created = true;
      try {
        request.transaction?.abort();
      } catch {
        // already aborted
      }
    };
    request.onerror = () => resolve(created ? [] : null);
    request.onblocked = () => resolve(null);
    request.onsuccess = () => {
      const db = request.result;
      try {
        if (!db.objectStoreNames.contains(KV)) {
          db.close();
          resolve([]);
          return;
        }
        const get = db.transaction(KV, "readonly").objectStore(KV).get(PACKS_KEY);
        get.onsuccess = () => {
          db.close();
          const row: unknown = get.result;
          const value =
            typeof row === "object" && row !== null
              ? (row as { value?: unknown }).value
              : undefined;
          resolve(enabledFromDoc(value, known));
        };
        get.onerror = () => {
          db.close();
          resolve(null);
        };
      } catch {
        db.close();
        resolve(null);
      }
    };
  });
}
