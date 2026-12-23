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
 * The symbolic pack end to end in node (MATH.md section 12, M4.0): the manifest passes the checks of PACKS.md section 2.4,
 * the kind names are the ones `KIND_OWNERS` gives to `symbolic`, the pack loads through the real loader and baker core
 * with the closure of the `math` and `qty` packs (the real `qty`, no stub), and is off by default, and the entries provide what the manifest says. The later work
 * packages add files and tests; none of these expectations changes except where a placeholder is replaced.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createPackLoader, KIND_OWNERS, validateManifest } from "@forge/packs";
import type { PackManifest, WorkerPackEntry } from "@forge/packs";
import { getExtKind, getLiteralTag, listExtKinds, registerExtKind } from "@forge/lang";
import { assembleRuntime, buildCatalogue } from "@forge/ops";
import type { WorkerPack } from "@forge/ops";
import { createNodePackProvider, createNodeProvider } from "@forge/ops/node";
import { createBakerCore } from "@forge/worker";
import { beforeAll, describe, expect, test } from "vitest";
import { RANK } from "../src/rank.js";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const mathRoot = fileURLToPath(new URL("../../math", import.meta.url)).replace(/\/$/, "");
const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url)).replace(
  /\/$/,
  "",
);
const readManifest = (dir: string): PackManifest =>
  JSON.parse(readFileSync(`${dir}/manifest.json`, "utf8")) as PackManifest;
const manifestJson = readManifest(root);
const qtyRoot = fileURLToPath(new URL("../../qty", import.meta.url)).replace(/\/$/, "");
const mathManifest = readManifest(mathRoot);
const qtyManifest = readManifest(qtyRoot);

/** The registry entry of a pack as the generator writes it, with the worker entry loaded from source. */
function entryOf(m: PackManifest, load: WorkerPackEntry["load"]): WorkerPackEntry {
  return {
    requires: m.requires.packs ?? [],
    vocabularies: m.vocabularies.map((v) => v.name),
    kinds: (m.kinds ?? []).map((k) => k.name),
    effects: m.capabilities.effects,
    load,
  };
}
const mathEntry = (): WorkerPackEntry =>
  entryOf(mathManifest, () => import("@forge/pack-math/worker"));
const qtyEntry = (): WorkerPackEntry =>
  entryOf(qtyManifest, () => import("@forge/pack-qty/worker"));
const entry = (): WorkerPackEntry => entryOf(manifestJson, () => import("../src/worker.js"));

/** The same pack with its vocabulary sources read from the file system by `createNodePackProvider`. */
function nodeEntry(): WorkerPackEntry {
  return entryOf(manifestJson, async () => {
    const worker = (await import("../src/worker.js")).default as WorkerPack;
    return { default: { ...worker, provider: createNodePackProvider(root) } };
  });
}

const loaderOver = (e: WorkerPackEntry) =>
  createPackLoader({
    core: createNodeProvider(coreRoot),
    packs: { math: mathEntry(), qty: qtyEntry(), symbolic: e },
  });

describe("the manifest (PACKS.md section 2.4)", () => {
  const context = {
    dirName: "symbolic",
    packageName: (JSON.parse(readFileSync(`${root}/package.json`, "utf8")) as { name: string })
      .name,
    coreVocabs: readdirSync(`${coreRoot}/vocab`)
      .filter((f) => f.endsWith(".fth"))
      .map((f) => f.slice(0, -4)),
    packs: [
      {
        id: "math",
        vocabularies: mathManifest.vocabularies.map((v) => v.name),
        kinds: (mathManifest.kinds ?? []).map((k) => k.name),
        requires: [] as string[],
      },
      {
        id: "qty",
        vocabularies: qtyManifest.vocabularies.map((v) => v.name),
        kinds: (qtyManifest.kinds ?? []).map((k) => k.name),
        requires: ["math"],
      },
    ],
    fileExists: (path: string) => existsSync(`${root}/${path}`),
    fileSize: (p: string) => statSync(`${root}/${p}`).size,
  };

  test("validates: the schema and every check that needs only the manifest and the files", () => {
    const result = validateManifest(manifestJson, context);
    expect(result).toEqual({ ok: true, manifest: expect.anything(), problems: [] });
  });

  test("the pack is internal until the owner ships it, asks for no capability, requires math and qty", () => {
    expect(manifestJson.channel).toBe("internal");
    expect(manifestJson.capabilities.effects).toEqual([]);
    expect(manifestJson.requires.packs).toEqual(["math", "qty"]);
  });

  test("owns exactly the kinds KIND_OWNERS gives to symbolic", () => {
    const owned = Object.entries(KIND_OWNERS)
      .filter(([, pack]) => pack === "symbolic")
      .map(([kind]) => kind)
      .sort();
    expect((manifestJson.kinds ?? []).map((k) => k.name).sort()).toEqual(owned);
    expect(owned).toEqual(["sym", "symlib"]);
  });

  test("a validated pack of another id may not claim these kind names (kind-reserved)", () => {
    const other = { ...manifestJson, id: "symx" };
    const result = validateManifest(other, { ...context, dirName: "symx" });
    expect(result.ok).toBe(false);
    expect(result.problems.some((p) => p.code === "kind-reserved")).toBe(true);
  });

  test("a pack without the requires of math and qty is refused where the pack is not in the build", () => {
    const result = validateManifest(manifestJson, { ...context, packs: [] });
    expect(result.ok).toBe(false);
    expect(result.problems.some((p) => p.code === "requires-unknown")).toBe(true);
  });

  test("vocabularies: three internal ones and the public algebra", () => {
    expect(manifestJson.vocabularies).toEqual([
      { name: "sym", internal: true },
      { name: "symlib", internal: true },
      { name: "symlayout", internal: true },
      { name: "algebra" },
    ]);
  });

  test("the kinds carry their literal tag; sym has a viewer and a helper, symlib neither", () => {
    expect(manifestJson.kinds).toEqual([
      {
        name: "sym",
        label: "algebraic expression",
        viewer: true,
        paramHelper: true,
        parser: "src/kinds/sym/shape.ts",
        tag: "sym",
      },
      { name: "symlib", label: "rule library", viewer: false, paramHelper: false, tag: "symlib" },
    ]);
  });

  test("the package exports what the registries and the page import", () => {
    const pkg = JSON.parse(readFileSync(`${root}/package.json`, "utf8")) as {
      name: string;
      exports: Record<string, unknown>;
    };
    expect(pkg.name).toBe("@forge/pack-symbolic");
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
    ).toEqual(["algebra", "sym", "symlayout", "symlib"].map((v) => `${v}.fth`));
  });

  test("the rank table is the one of the math pack and of the qty pack", () => {
    // a pack cannot import another pack's source, so the tables in their rank.ts are read as text
    for (const dir of [mathRoot, qtyRoot]) {
      const source = readFileSync(`${dir}/src/rank.ts`, "utf8");
      const parsed = Object.fromEntries(
        [...source.matchAll(/^\s+(\w+): (\d+),$/gm)].map((m) => [m[1], Number(m[2])]),
      );
      expect(RANK).toEqual(parsed);
    }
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

  test("loads with the math and qty closure, is echoed in InitInfo and registers its two kinds", async () => {
    for (const make of [entry, nodeEntry]) {
      const baker = createBakerCore({ packLoader: loaderOver(make()) });
      const info = await baker.init({ packs: ["math", "qty", "symbolic"] });
      // each pack comes after what it requires
      expect(info.packs).toEqual(["math", "qty", "symbolic"]);
      for (const v of ["rat", "calc", "qty", "unitlib", "quantity", "sym", "symlib", "algebra"]) {
        expect(info.vocabs).toContain(v);
      }
      for (const k of ["rat", "cplx", "matrix", "qty", "unitlib", "sym", "symlib"]) {
        expect(getExtKind(k)?.kind).toBe(k);
      }
      await baker.dispose();
    }
  });

  test("the pack is refused without its requirements, and they do not enable it", async () => {
    const noQty = createPackLoader({
      core: createNodeProvider(coreRoot),
      packs: { math: mathEntry(), symbolic: entry() },
    });
    const alone = createBakerCore({ packLoader: noQty });
    await expect(alone.init({ packs: ["math", "symbolic"] })).rejects.toThrow(/requires .*'qty'/);
    await alone.dispose();
    const baker = createBakerCore({ packLoader: loaderOver(entry()) });
    const info = await baker.init({ packs: ["math", "qty"] });
    expect(info.packs).toEqual(["math", "qty"]);
    expect(info.vocabs).not.toContain("symlib");
    await baker.dispose();
  });

  test("is off by default: `vocabs: all` loads core only, and a bare init loads no pack", async () => {
    for (const init of [{ vocabs: "all" as const }, {}]) {
      const baker = createBakerCore({ packLoader: loaderOver(entry()) });
      const info = await baker.init(init);
      expect(info.packs).toEqual([]);
      for (const v of ["sym", "symlib", "algebra"]) expect(info.vocabs).not.toContain(v);
      await baker.dispose();
    }
  });

  test("algebra, the one public vocabulary, holds the eight ops of M4.7 and the two of M6.1", async () => {
    const bundle = await loaderOver(entry()).loadBundle("all", ["math", "qty", "symbolic"]);
    const catalogue = buildCatalogue(assembleRuntime(bundle), {
      onlyVocabs: ["algebra"],
      warn: () => undefined,
    });
    expect(catalogue.ops.map((o) => o.qname).sort()).toEqual(
      [
        ..."approximate collect eval expand pretty rewrite show simplify to-text where".split(" "),
      ].map((n) => `algebra:${n}`),
    );
  });

  test("kind-registered: the worker entry registers exactly the kinds and tags of the manifest", async () => {
    const pack = (await import("../src/worker.js")).default as WorkerPack;
    const registered: string[] = [];
    pack.registerKinds((k) => {
      registered.push(k.kind);
      if (getExtKind(k.kind) === undefined) registerExtKind(k);
    });
    expect(registered.sort()).toEqual((manifestJson.kinds ?? []).map((k) => k.name).sort());
    for (const k of manifestJson.kinds ?? []) {
      expect(listExtKinds()).toContain(k.name);
      expect(getLiteralTag(k.tag as string)).toMatchObject({ tag: k.tag, kind: k.name });
    }
    expect(getExtKind("sym")?.rank).toBe(RANK.sym);
    // a library is not a number: no rank, so every math method declines it
    expect(getExtKind("symlib")?.rank).toBeUndefined();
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
