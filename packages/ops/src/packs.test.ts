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
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "vitest";
import { createBundleLoader, createCompositeProvider } from "./bundle.js";
import { PackConflictError, PackInitError, createPackProvider } from "./packs.js";
import { createNodePackProvider } from "./sources-node.js";
import type { PrimitiveModule, VocabSourceProvider } from "./types.js";

const prim = (vocab: string): PrimitiveModule => ({
  primitives: [
    {
      vocab,
      name: "echo",
      effect: "( bytes -- bytes )",
      fn: (b: Uint8Array) => b.slice(),
      doc: "test",
      category: "Test",
    } as never,
  ],
});

const fth = (vocab: string, body = ""): string => `IN: ${vocab}\n${body}\n`;

describe("PackInitError", () => {
  test("carries the reason and a frozen detail", () => {
    const e = new PackInitError("unknown-pack", "no", { pack: "x" });
    expect(e).toBeInstanceOf(Error);
    expect(e.reason).toBe("unknown-pack");
    expect(e.detail).toEqual({ pack: "x" });
    expect(Object.isFrozen(e.detail)).toBe(true);
    const c = new PackConflictError("clash", { vocab: "v" });
    expect(c).toBeInstanceOf(PackInitError);
    expect(c.reason).toBe("pack-conflict");
  });
});

describe("createPackProvider", () => {
  test("names files and primitive modules by their base names, sorted, skipping tests and declarations", async () => {
    const p = createPackProvider({
      fth: { "../vocab/b.fth": fth("b"), "../vocab/a.fth": fth("a") },
      prims: {
        "./prims/b.ts": () => Promise.resolve(prim("b")),
        "./prims/a.js": () => Promise.resolve(prim("a")),
        "./prims/a.test.ts": () => Promise.reject(new Error("a test")),
        "./prims/c.d.ts": () => Promise.reject(new Error("a declaration")),
      },
    });
    expect((await p.fthFiles()).map((f) => f.name)).toEqual(["a.fth", "b.fth"]);
    expect(Object.keys(p.primitiveLoaders()).sort()).toEqual(["a", "b"]);
  });

  test("two files for one vocabulary throw PackConflictError", () => {
    expect(() =>
      createPackProvider({ fth: { "../vocab/a.fth": "", "../other/a.fth": "" }, prims: {} }),
    ).toThrow(PackConflictError);
    const load = () => Promise.resolve(prim("a"));
    expect(() =>
      createPackProvider({ fth: {}, prims: { "./prims/a.ts": load, "./prims/a.js": load } }),
    ).toThrow(PackConflictError);
  });
});

describe("createCompositeProvider", () => {
  const a = createPackProvider({
    fth: { "a.fth": fth("a") },
    prims: { "p.ts": () => Promise.resolve(prim("p")) },
  });
  const b = createPackProvider({
    fth: { "b.fth": fth("b", ": f ( x:bytes -- bytes ) x a:g ;") },
    prims: { "q.ts": () => Promise.resolve(prim("q")) },
  });

  test("merges the files (sorted) and the primitive loaders", async () => {
    const both = createCompositeProvider([b, a]);
    expect((await both.fthFiles()).map((f) => f.name)).toEqual(["a.fth", "b.fth"]);
    expect(Object.keys(both.primitiveLoaders()).sort()).toEqual(["p", "q"]);
  });

  test("an empty list is an empty provider", async () => {
    const none = createCompositeProvider([]);
    expect(await none.fthFiles()).toEqual([]);
    expect(none.primitiveLoaders()).toEqual({});
  });

  test("a repeated file name throws PackConflictError with the vocabulary", async () => {
    const dup = createPackProvider({ fth: { "x/a.fth": fth("a") }, prims: {} });
    const err = await createCompositeProvider([a, dup])
      .fthFiles()
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PackConflictError);
    expect((err as PackConflictError).detail).toEqual({ vocab: "a" });
  });

  test("a repeated primitive module name throws PackConflictError with the vocabulary", () => {
    const dup = createPackProvider({
      fth: {},
      prims: { "p.ts": () => Promise.resolve(prim("p")) },
    });
    const both = createCompositeProvider([a, dup]);
    expect(() => both.primitiveLoaders()).toThrow(PackConflictError);
    try {
      both.primitiveLoaders();
    } catch (e) {
      expect((e as PackConflictError).detail).toEqual({ vocab: "p" });
    }
  });

  test("a bundle loader over a clash fails the scan, and the failure is not cached", async () => {
    const dup = createPackProvider({ fth: { "x/a.fth": fth("a") }, prims: {} });
    let providers: VocabSourceProvider[] = [a, dup];
    const load = createBundleLoader({
      fthFiles: () => createCompositeProvider(providers).fthFiles(),
      primitiveLoaders: () => createCompositeProvider(providers).primitiveLoaders(),
    });
    await expect(load("all")).rejects.toBeInstanceOf(PackConflictError);
    providers = [a, b];
    expect((await load("all")).vocabs).toEqual(["a", "b", "p", "q"]);
  });
});

describe("createNodePackProvider", () => {
  const base = fileURLToPath(import.meta.url).replace(/\/src\/[^/]*$/, "/.tmp-pack-provider-test/");
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(`${base}pack-`);
  afterAll(() => rmSync(base, { recursive: true, force: true }));

  test("reads vocab/*.fth and the primitive modules of a pack directory", async () => {
    mkdirSync(`${root}/vocab`, { recursive: true });
    mkdirSync(`${root}/src/prims`, { recursive: true });
    mkdirSync(`${root}/dist/prims`, { recursive: true });
    writeFileSync(`${root}/vocab/pn.fth`, fth("pn"));
    writeFileSync(`${root}/vocab/notes.txt`, "not a vocabulary");
    const module =
      'export const primitives = [{ vocab: "pnp", name: "echo", effect: "( bytes -- bytes )", fn: (b) => b.slice(), doc: "t", category: "Test" }];\n';
    writeFileSync(`${root}/src/prims/pnp.ts`, module);
    writeFileSync(`${root}/dist/prims/pnp.js`, module);
    const p = createNodePackProvider(root);
    expect((await p.fthFiles()).map((f) => f.name)).toEqual(["pn.fth"]);
    expect(Object.keys(p.primitiveLoaders())).toEqual(["pnp"]);
    const bundle = await createBundleLoader(p)("all");
    expect(bundle.vocabs).toEqual(["pn", "pnp"]);
    expect(bundle.primitives.map((d) => d.name)).toEqual(["echo"]);
  });

  test("a directory with no vocab and no prims is empty", async () => {
    const p = createNodePackProvider(`${root}/missing`);
    expect(await p.fthFiles()).toEqual([]);
    expect(p.primitiveLoaders()).toEqual({});
  });
});
