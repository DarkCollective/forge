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
 * The math pack skeleton end to end in node (MATH.md section 12, M2.0): the manifest passes the checks of PACKS.md
 * section 2.4, the kind names are the ones `KIND_OWNERS` gives to `math`, the pack loads through the real loader and
 * baker core and is off by default, and the entries provide what the manifest says. The later work packages add files
 * and tests; none of these expectations changes except where a placeholder is replaced (marked below).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createPackLoader, KIND_OWNERS, validateManifest } from "@forge/packs";
import type { PackManifest, WorkerPackEntry } from "@forge/packs";
import { ForgeError, getExtKind, getLiteralTag, listExtKinds } from "@forge/lang";
import { assembleRuntime, buildCatalogue } from "@forge/ops";
import type { WorkerPack } from "@forge/ops";
import { createNodePackProvider, createNodeProvider } from "@forge/ops/node";
import { createBakerCore } from "@forge/worker";
import { beforeAll, describe, expect, test } from "vitest";
import { RANK } from "../src/rank.js";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const manifestJson = JSON.parse(readFileSync(`${root}/manifest.json`, "utf8")) as PackManifest;
const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url)).replace(
  /\/$/,
  "",
);

/** The registry entry of the pack as the generator writes it, with the worker entry loaded from source. */
function entry(): WorkerPackEntry {
  return {
    requires: manifestJson.requires.packs ?? [],
    vocabularies: manifestJson.vocabularies.map((v) => v.name),
    kinds: (manifestJson.kinds ?? []).map((k) => k.name),
    effects: manifestJson.capabilities.effects,
    load: () => import("../src/worker.js"),
  };
}

/** The same pack with its vocabulary sources read from the file system by `createNodePackProvider`. */
function nodeEntry(): WorkerPackEntry {
  return {
    ...entry(),
    load: async () => {
      const worker = (await import("../src/worker.js")).default as WorkerPack;
      return { default: { ...worker, provider: createNodePackProvider(root) } };
    },
  };
}

const loaderOver = (e: WorkerPackEntry) =>
  createPackLoader({ core: createNodeProvider(coreRoot), packs: { math: e } });

describe("the manifest (PACKS.md section 2.4)", () => {
  const context = {
    dirName: "math",
    packageName: (JSON.parse(readFileSync(`${root}/package.json`, "utf8")) as { name: string })
      .name,
    coreVocabs: readdirSync(`${coreRoot}/vocab`)
      .filter((f) => f.endsWith(".fth"))
      .map((f) => f.slice(0, -4)),
    packs: [],
    fileExists: (path: string) => existsSync(`${root}/${path}`),
    fileSize: (p: string) => statSync(`${root}/${p}`).size,
  };

  test("validates: the schema and every check that needs only the manifest and the files", () => {
    const result = validateManifest(manifestJson, context);
    expect(result).toEqual({ ok: true, manifest: expect.anything(), problems: [] });
  });

  test("the pack is internal until the owner ships it, asks for no capability, requires no pack", () => {
    expect(manifestJson.channel).toBe("internal");
    expect(manifestJson.capabilities.effects).toEqual([]);
    expect(manifestJson.requires.packs ?? []).toEqual([]);
  });

  test("owns exactly the kinds KIND_OWNERS gives to math, except the reserved and unbuilt dec", () => {
    const owned = Object.entries(KIND_OWNERS)
      .filter(([, pack]) => pack === "math")
      .map(([kind]) => kind)
      .filter((kind) => kind !== "dec")
      .sort();
    expect((manifestJson.kinds ?? []).map((k) => k.name).sort()).toEqual(owned);
    expect(owned).toEqual(["cplx", "matrix", "rat"]);
  });

  test("a validated pack of another id may not claim these kind names (kind-reserved)", () => {
    const other = { ...manifestJson, id: "mathx" };
    const result = validateManifest(other, { ...context, dirName: "mathx" });
    expect(result.ok).toBe(false);
    expect(result.problems.some((p) => p.code === "kind-reserved")).toBe(true);
  });

  test("vocabularies: four internal helpers and the public calc", () => {
    expect(manifestJson.vocabularies).toEqual([
      { name: "rat", internal: true },
      { name: "cplx", internal: true },
      { name: "matrix", internal: true },
      { name: "math", internal: true },
      { name: "calc" },
    ]);
  });

  test("the kinds carry their literal tag, and no viewer or helper yet (M6.2 adds the matrix viewer)", () => {
    expect(manifestJson.kinds).toEqual([
      { name: "rat", label: "fraction", viewer: false, paramHelper: false, tag: "rat" },
      { name: "cplx", label: "complex number", viewer: false, paramHelper: false, tag: "cplx" },
      { name: "matrix", label: "matrix", viewer: false, paramHelper: false, tag: "matrix" },
    ]);
  });

  test("the package exports what the registries and the page import", () => {
    const pkg = JSON.parse(readFileSync(`${root}/package.json`, "utf8")) as {
      name: string;
      exports: Record<string, unknown>;
    };
    expect(pkg.name).toBe("@forge/pack-math");
    expect(Object.keys(pkg.exports).sort()).toEqual([
      "./catalogue.json",
      "./checks.json",
      "./help.json",
      "./page",
      "./worker",
    ]);
  });

  test("vocab-file: every vocabulary has a file, and there are no stray files", () => {
    expect(
      readdirSync(`${root}/vocab`)
        .filter((f) => f.endsWith(".fth"))
        .sort(),
    ).toEqual(["calc", "cplx", "math", "matrix", "rat"].map((v) => `${v}.fth`));
  });
});

describe("the pack through the real loader and baker core, in node", () => {
  // `createNodePackProvider` reads the compiled primitive modules in `dist/prims`, so the pack is built first. This is
  // also the check that the pack compiles.
  beforeAll(() => {
    const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
    execFileSync(process.execPath, [tsc, "-p", `${root}/tsconfig.build.json`], { cwd: root });
    expect(existsSync(`${root}/dist/worker.js`)).toBe(true);
  }, 120_000);

  test("loads when enabled, is echoed in InitInfo and registers its three kinds", async () => {
    for (const make of [entry, nodeEntry]) {
      const baker = createBakerCore({ packLoader: loaderOver(make()) });
      const info = await baker.init({ packs: ["math"] });
      expect(info.packs).toEqual(["math"]);
      for (const v of ["rat", "cplx", "matrix", "math", "calc"]) expect(info.vocabs).toContain(v);
      for (const k of ["rat", "cplx", "matrix"]) expect(getExtKind(k)?.kind).toBe(k);
      await baker.dispose();
    }
  });

  test("is off by default: `vocabs: all` loads core only, and a bare init loads no pack", async () => {
    for (const init of [{ vocabs: "all" as const }, {}]) {
      const baker = createBakerCore({ packLoader: loaderOver(entry()) });
      const info = await baker.init(init);
      expect(info.packs).toEqual([]);
      for (const v of ["rat", "cplx", "matrix", "math", "calc"])
        expect(info.vocabs).not.toContain(v);
      await baker.dispose();
    }
  });

  test("the pack has no public op yet; calc, the one public vocabulary, is empty until M2.6", async () => {
    const loader = loaderOver(entry());
    const bundle = await loader.loadBundle("all", ["math"]);
    const catalogue = buildCatalogue(assembleRuntime(bundle), {
      onlyVocabs: ["calc"],
      warn: () => undefined,
    });
    expect(catalogue.ops).toEqual([]);
  });

  test("kind-registered: the worker entry registers exactly the kinds and tags of the manifest, at their ranks", async () => {
    const pack = (await import("../src/worker.js")).default as WorkerPack;
    const registered: string[] = [];
    pack.registerKinds((k) => registered.push(k.kind));
    expect(registered.sort()).toEqual((manifestJson.kinds ?? []).map((k) => k.name).sort());
    for (const k of manifestJson.kinds ?? []) {
      expect(listExtKinds()).toContain(k.name);
      expect(getExtKind(k.name)?.rank).toBe(RANK[k.name as keyof typeof RANK]);
      expect(getLiteralTag(k.tag as string)).toMatchObject({ tag: k.tag, kind: k.name });
    }
  });

  // M2.1 to M2.3 each delete the line of their kind from this list when they replace the placeholder.
  test("PLACEHOLDER (M2.0): every call on a stub kind fails with 'not implemented in M2.0'", async () => {
    for (const [name, wp] of [
      ["rat", "M2.1"],
      ["cplx", "M2.2"],
      ["matrix", "M2.3"],
    ] as const) {
      const k = getExtKind(name);
      for (const call of [
        () => k?.equals({}, {}),
        () => k?.sizeOf({}),
        () => k?.toText({}, 10),
        () => k?.fromText?.("1"),
        () => getLiteralTag(name)?.parse("1"),
      ]) {
        try {
          call();
          expect.unreachable("a stub must throw");
        } catch (e) {
          expect(e).toBeInstanceOf(ForgeError);
          expect((e as ForgeError).message).toContain("not implemented in M2.0");
          expect((e as ForgeError).message).toContain(wp);
        }
      }
    }
  });
});

describe("the page entry", () => {
  test("provides no viewer and no helper, as the manifest says", async () => {
    const page = (await import("../src/page.js")).default;
    const kinds = manifestJson.kinds ?? [];
    expect(Object.keys(page.viewers).sort()).toEqual(
      kinds.filter((k) => k.viewer).map((k) => k.name),
    );
    expect(Object.keys(page.helpers).sort()).toEqual(
      kinds.filter((k) => k.paramHelper).map((k) => k.name),
    );
    expect(page.packApi).toBe(1);
  });
});
