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
import { describe, expect, it, vi } from "vitest";
import { createMemoryDatabase, getKv, setKv, type Database } from "../persist/db.js";
import { createVariableStore, type TabChannel } from "./store.js";
import {
  MAX_TOTAL_CHARS,
  MAX_VARIABLE_CHARS,
  asVariable,
  editText,
  nameProblem,
  roomProblem,
  type Variable,
} from "./variable.js";

const int = (name: string, n: number): Variable => ({
  name,
  data: `["int","${n}"]`,
  type: "int",
  text: String(n),
});

describe("names of variables", () => {
  it.each(["A", "a", "x_1", "θ", "result", "my-register", "Longer2"])("takes %s", (name) => {
    expect(nameProblem(name)).toBeNull();
  });
  it.each(["", "1a", "_a", "a b", "A-B", "e", "i", "pi", "a".repeat(33), "$a"])(
    "refuses '%s'",
    (name) => {
      expect(nameProblem(name)).not.toBeNull();
    },
  );
});

describe("room for variables", () => {
  it("limits one value and all of them, and does not count the old value", () => {
    const quarter = MAX_VARIABLE_CHARS;
    const full = new Map(
      Array.from({ length: MAX_TOTAL_CHARS / quarter }, (_, i) => [`v${i}`, quarter]),
    );
    expect(roomProblem(new Map(), "A", quarter)).toBeNull();
    expect(roomProblem(new Map(), "A", quarter + 1)).toMatch(/1 MB/);
    expect(roomProblem(full, "A", 1)).toMatch(/20 MB/);
    expect(roomProblem(full, "v0", quarter)).toBeNull();
  });
});

describe("variables as untrusted input", () => {
  it("takes only what is one", () => {
    expect(asVariable(int("A", 1))).toEqual(int("A", 1));
    for (const bad of [null, 1, {}, { ...int("A", 1), name: "1" }, { ...int("A", 1), data: 5 }])
      expect(asVariable(bad)).toBeNull();
  });
  it("offers a text to edit for a value that has one", () => {
    const of = (data: string): string | null => editText({ ...int("A", 1), data });
    expect(of('["int","5"]')).toBe("5");
    expect(of('["bool",true]')).toBe("true");
    expect(of('["ext","rat","1/2"]')).toBe("1/2");
    expect(of('["list",[]]')).toBeNull();
    expect(of("nonsense")).toBeNull();
  });
});

/** Two tabs of one browser: what one posts the other gets. */
function channels(): [TabChannel, TabChannel] {
  const listeners: ((e: { readonly data: unknown }) => void)[][] = [[], []];
  const make = (own: number): TabChannel => ({
    postMessage: (data) => listeners[1 - own]?.forEach((l) => l({ data })),
    addEventListener: (_type, l) => void listeners[own]?.push(l),
  });
  return [make(0), make(1)];
}

describe("the store of variables", () => {
  const open = (db: Database) => () => Promise.resolve(db);

  it("keeps variables between visits, and drops a row that is not one", async () => {
    const db = createMemoryDatabase();
    const store = createVariableStore(open(db));
    await store.apply({ set: [int("B", 2), int("A", 1)], removed: [] }, "page", "storing");
    await setKv(db, "variable:bad", { name: "other", data: 1 });
    await setKv(db, "console-stack", "[]");
    const next = createVariableStore(open(db));
    await next.ready;
    expect(next.list().map((v) => v.name)).toEqual(["A", "B"]);
    await next.apply({ set: [], removed: ["A"] }, "page", "deleting A");
    expect(await getKv(db, "variable:A")).toBeUndefined();
    expect(await getKv(db, "variable:B")).toEqual(int("B", 2));
  });

  it("takes changes back one at a time, a new value included", async () => {
    const db = createMemoryDatabase();
    const store = createVariableStore(open(db));
    await store.apply({ set: [int("A", 1)], removed: [] }, "worker", "storing A");
    await store.apply({ set: [int("A", 2)], removed: [] }, "worker", "storing A");
    await store.apply({ set: [], removed: ["A"] }, "page", "deleting A");
    expect(store.undoable()).toBe("deleting A");
    await store.undo();
    expect(store.get("A")).toEqual(int("A", 2));
    await store.undo();
    expect(store.get("A")).toEqual(int("A", 1));
    await store.undo();
    expect(store.list()).toEqual([]);
    expect(store.undoable()).toBeNull();
    expect(await getKv(db, "variable:A")).toBeUndefined();
  });

  it("renames, but not over another variable", async () => {
    const store = createVariableStore(open(createMemoryDatabase()));
    await store.apply({ set: [int("A", 1), int("B", 2)], removed: [] }, "page", "storing");
    await expect(store.rename("A", "B")).rejects.toThrow(/already/);
    await expect(store.rename("A", "1")).rejects.toThrow(/letters/);
    await expect(store.rename("Z", "C")).rejects.toThrow(/no variable/);
    await store.rename("A", "C");
    expect(store.list().map((v) => [v.name, v.text])).toEqual([
      ["B", "2"],
      ["C", "1"],
    ]);
    await store.undo();
    expect(store.list().map((v) => v.name)).toEqual(["A", "B"]);
  });

  it("follows another tab, whose changes to other variables stay", async () => {
    const db = createMemoryDatabase();
    const [one, two] = channels();
    const a = createVariableStore(open(db), one);
    const b = createVariableStore(open(db), two);
    await Promise.all([a.ready, b.ready]);
    const seen: unknown[] = [];
    b.subscribe((names, origin) => seen.push([names, origin]));
    await a.apply({ set: [int("A", 1)], removed: [] }, "page", "storing A");
    await vi.waitFor(() => expect(b.get("A")).toEqual(int("A", 1)));
    expect(seen).toEqual([[["A"], "tab"]]);
    await b.apply({ set: [int("B", 2)], removed: [] }, "page", "storing B");
    await vi.waitFor(() => expect(a.list().map((v) => v.name)).toEqual(["A", "B"]));
    expect(a.undoable()).toBe("storing A");
  });

  it("says when changes do not fit together", async () => {
    const store = createVariableStore(open(createMemoryDatabase()));
    const big = (name: string): Variable => ({
      ...int(name, 1),
      data: "x".repeat(MAX_VARIABLE_CHARS),
    });
    const set = Array.from({ length: MAX_TOTAL_CHARS / MAX_VARIABLE_CHARS }, (_, i) =>
      big(`v${i}`),
    );
    expect(store.roomFor({ set, removed: [] })).toBeNull();
    expect(store.roomFor({ set: [...set, int("one", 1)], removed: [] })).toMatch(/20 MB/);
    await store.apply({ set, removed: [] }, "page", "storing");
    expect(store.roomFor({ set: [int("one", 1)], removed: [] })).toMatch(/20 MB/);
    expect(store.roomFor({ set: [int("one", 1)], removed: ["v0"] })).toBeNull();
  });

  it("keeps a change on the page when the browser refuses to write it, and says so", async () => {
    const db: Database = {
      ...createMemoryDatabase(),
      put: () => Promise.reject(new Error("quota")),
    };
    const store = createVariableStore(open(db));
    await expect(
      store.apply({ set: [int("A", 1)], removed: [] }, "page", "storing A"),
    ).rejects.toThrow("quota");
    expect(store.get("A")).toEqual(int("A", 1));
  });
});
