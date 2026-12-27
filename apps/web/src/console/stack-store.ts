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
// The stack of the console between visits: one kv row, there only while the user has the setting on. The row is both the
// setting and the stack, so turning it off deletes both at once.
import { getKv, setKv, type Database } from "../persist/db.js";

export const KV_CONSOLE_STACK = "console-stack";

export interface StackStore {
  /** Whether the stack is kept, and the saved text (null when there is none). */
  load(): Promise<{ readonly keep: boolean; readonly data: string | null }>;
  save(data: string): Promise<void>;
  /** On: an empty row, until the first save. Off: no row. */
  setKeep(keep: boolean): Promise<void>;
}

export function createStackStore(open: () => Promise<Database>): StackStore {
  return {
    async load() {
      const row = await getKv<unknown>(await open(), KV_CONSOLE_STACK);
      return { keep: typeof row === "string", data: typeof row === "string" ? row : null };
    },
    async save(data) {
      await setKv(await open(), KV_CONSOLE_STACK, data);
    },
    async setKeep(keep) {
      const db = await open();
      if (keep) await setKv(db, KV_CONSOLE_STACK, "[]");
      else await db.delete("kv", KV_CONSOLE_STACK);
    },
  };
}
