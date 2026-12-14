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
import type { Catalogue, CatalogueOp } from "@forge/ops";
import { describe, expect, test, vi } from "vitest";
import { buildPool, createOffPackSource, loadScope, saveScope } from "./scope-search.js";
import type { PackListing } from "./scope-search.js";

const op = (qname: string, vocab: string): CatalogueOp =>
  ({
    qname,
    name: qname.split(":")[1] ?? qname,
    vocab,
    aliases: [],
    doc: null,
    category: null,
  }) as unknown as CatalogueOp;

const PACKS: PackListing[] = [
  {
    id: "machines",
    name: "Machines",
    vocabularies: [
      { name: "enigma", internal: false },
      { name: "mutil", internal: true },
    ],
    fragments: () => Promise.resolve({ catalogue: "/machines.json" }),
  },
  {
    id: "stego",
    name: "Stego",
    vocabularies: [{ name: "lsb", internal: false }],
    fragments: () => Promise.resolve({ catalogue: "/stego.json" }),
  },
];
const FRAGMENTS: Record<string, CatalogueOp[]> = {
  "/machines.json": [op("enigma:encrypt", "enigma"), op("mutil:helper", "mutil")],
  "/stego.json": [op("lsb:extract", "lsb")],
};
const CORE_OPS = [op("hex:encode", "hex"), op("b64:decode", "b64")];

function setup() {
  const fetcher = vi.fn((url: string) =>
    Promise.resolve({ format: 1, ops: FRAGMENTS[url], vocabs: [] } as unknown as Catalogue),
  );
  return { fetcher, source: createOffPackSource(PACKS, fetcher) };
}
const none = { sources: [] as string[] };

describe("buildPool", () => {
  test("the default scope is the catalogue itself and fetches nothing", () => {
    const { source, fetcher } = setup();
    const pool = buildPool(CORE_OPS, none, { kind: "enabled" }, [], source);
    expect(pool.ops).toBe(CORE_OPS);
    expect(pool.missing).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
  });
  test("all packs reports the packs it still needs, then lists their ops labelled", async () => {
    const { source, fetcher } = setup();
    expect(buildPool(CORE_OPS, none, { kind: "all" }, [], source).missing).toEqual([
      "machines",
      "stego",
    ]);
    await Promise.all([source.load("machines"), source.load("stego")]);
    const pool = buildPool(CORE_OPS, none, { kind: "all" }, [], source);
    expect(pool.missing).toEqual([]);
    expect(pool.ops.map((o) => o.qname)).toEqual([
      "hex:encode",
      "b64:decode",
      "enigma:encrypt",
      "lsb:extract",
    ]);
    expect([...pool.off]).toEqual([
      ["enigma:encrypt", "machines"],
      ["lsb:extract", "stego"],
    ]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  test("a pack that is on is searched from the catalogue, not fetched", () => {
    const { source, fetcher } = setup();
    const pool = buildPool(CORE_OPS, none, { kind: "all" }, ["machines", "stego"], source);
    expect(pool.missing).toEqual([]);
    expect(pool.off.size).toBe(0);
    expect(fetcher).not.toHaveBeenCalled();
  });
  test("a pack: word restricts to that pack whatever the scope", async () => {
    const { source } = setup();
    await source.load("stego");
    const pool = buildPool(CORE_OPS, { sources: ["stego"] }, { kind: "enabled" }, [], source);
    expect(pool.ops.map((o) => o.qname)).toEqual(["lsb:extract"]);
    const core = buildPool(CORE_OPS, { sources: ["core"] }, { kind: "all" }, [], source);
    expect(core.ops.map((o) => o.qname)).toEqual(["hex:encode", "b64:decode"]);
  });
  test("pack: words alone give every op of those sources, fetching what is missing", async () => {
    const { source } = setup();
    const before = buildPool(CORE_OPS, { sources: ["machines"] }, { kind: "enabled" }, [], source);
    expect(before.missing).toEqual(["machines"]);
    await source.load("machines");
    const pool = buildPool(CORE_OPS, { sources: ["machines"] }, { kind: "enabled" }, [], source);
    expect(pool.ops.map((o) => o.qname)).toEqual(["enigma:encrypt"]);
    expect(pool.off.get("enigma:encrypt")).toBe("machines");
  });
  test("a chosen set without core leaves core out", () => {
    const { source } = setup();
    const pool = buildPool(CORE_OPS, none, { kind: "some", sources: ["machines"] }, [], source);
    expect(pool.ops).toEqual([]);
    expect(pool.missing).toEqual(["machines"]);
  });
});

describe("the fragment source", () => {
  test("fetches once however often it is asked, and leaves internal vocabularies out", async () => {
    const { source, fetcher } = setup();
    await Promise.all([source.load("machines"), source.load("machines")]);
    await source.load("machines");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(source.cached("machines")?.map((o) => o.qname)).toEqual(["enigma:encrypt"]);
  });
  test("a failed fetch rejects and is tried again on the next ask", async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new Error("HTTP 500"))
      .mockResolvedValue({ format: 1, ops: [], vocabs: [] });
    const source = createOffPackSource(PACKS, fetcher);
    await expect(source.load("stego")).rejects.toThrow("HTTP 500");
    await source.load("stego");
    expect(source.cached("stego")).toEqual([]);
  });
  test("names and sources", () => {
    const { source } = setup();
    expect(source.nameOf("machines")).toBe("Machines");
    expect(source.sourceOf("enigma")).toBe("machines");
    expect(source.sourceOf("hex")).toBe("core");
  });
});

describe("remembered scope", () => {
  test("round trip and bad data", () => {
    const mem = new Map<string, string>();
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
    };
    expect(loadScope(["stego"], storage)).toEqual({ kind: "enabled" });
    saveScope({ kind: "some", sources: ["core", "stego"] }, storage);
    expect(loadScope(["stego"], storage)).toEqual({ kind: "some", sources: ["core", "stego"] });
    mem.set("forge.opsScope", "{not json");
    expect(loadScope(["stego"], storage)).toEqual({ kind: "enabled" });
    expect(loadScope(["stego"], undefined)).toEqual({ kind: "enabled" });
  });
});
