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

import { describe, expect, it } from "vitest";
import { createMemoryDatabase } from "../persist/db.js";
import { EMPTY_DOC, PACKS_KEY, loadDoc, parseDoc, saveDoc } from "./store.js";

const good = { enabled: true, version: "0.1.0", granted: { effects: [], csp: {} }, at: 5 };

describe("parseDoc", () => {
  it("accepts a good document", () => {
    const doc = parseDoc({ v: 1, packs: { relix: good }, pending: null });
    expect(doc.packs.relix).toEqual(good);
    expect(doc.pending).toBeNull();
  });
  it("is empty for anything that is not a version 1 document", () => {
    expect(parseDoc(undefined)).toBe(EMPTY_DOC);
    expect(parseDoc("x")).toBe(EMPTY_DOC);
    expect(parseDoc({ v: 2, packs: {} })).toBe(EMPTY_DOC);
    expect(parseDoc({ v: 1, packs: [] })).toBe(EMPTY_DOC);
  });
  it("drops a record that fails validation and keeps the others", () => {
    const doc = parseDoc({
      v: 1,
      packs: {
        ok: good,
        "Bad Id": good,
        noflag: { ...good, enabled: "yes" },
        noversion: { ...good, version: 3 },
        noat: { ...good, at: Number.NaN },
        nogrant: { ...good, granted: null },
        badeffects: { ...good, granted: { effects: [1], csp: {} } },
        badcsp: { ...good, granted: { effects: [], csp: { "media-src": "blob:" } } },
        nocsp: { ...good, granted: { effects: [] } },
      },
    });
    expect(Object.keys(doc.packs)).toEqual(["ok"]);
  });
  it("ignores a pending mark that is not an id", () => {
    expect(parseDoc({ v: 1, packs: {}, pending: "not an id" }).pending).toBeNull();
    expect(parseDoc({ v: 1, packs: {}, pending: "relix" }).pending).toBe("relix");
  });
  it("keeps at most 64 records", () => {
    const packs = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`p${i}`, good]));
    expect(Object.keys(parseDoc({ v: 1, packs }).packs)).toHaveLength(64);
  });
});

describe("the store in the kv store", () => {
  it("round-trips one document under the key packs", async () => {
    const db = createMemoryDatabase();
    expect(await loadDoc(db)).toBe(EMPTY_DOC);
    await saveDoc(db, { v: 1, packs: { relix: good }, pending: "relix" });
    expect((await db.get<{ key: string }>("kv", PACKS_KEY))?.key).toBe("packs");
    const back = await loadDoc(db);
    expect(back.packs.relix).toEqual(good);
    expect(back.pending).toBe("relix");
  });
  it("reads a damaged value as the empty document", async () => {
    const db = createMemoryDatabase();
    await db.put("kv", { key: PACKS_KEY, value: { v: 1, packs: "nope" } });
    expect(await loadDoc(db)).toBe(EMPTY_DOC);
  });
  it("reads as empty when the database throws", async () => {
    const db = { ...createMemoryDatabase(), get: () => Promise.reject(new Error("blocked")) };
    expect(await loadDoc(db as never)).toBe(EMPTY_DOC);
  });
});
