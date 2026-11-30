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
 * The demo pack end to end in node (PACKS.md section 13, P8a): the manifest passes the checks of section 2.4, the pack
 * loads through the real pack loader and the real baker core, its ops bake, its vectors pass, and what the manifest says
 * the entries provide is what they provide. The page-side checks (`viewer-missing`, `helper-missing`) are made here too.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createPackLoader, validateManifest } from "@forge/packs";
import type { PackManifest, WorkerPackEntry } from "@forge/packs";
import { getExtKind, listExtKinds } from "@forge/lang";
import { assembleRuntime, buildCatalogue } from "@forge/ops";
import type { WorkerPack } from "@forge/ops";
import { createNodePackProvider, createNodeProvider } from "@forge/ops/node";
import { createBakerCore, runOpVectors } from "@forge/worker";
import type { Baker, BakeResult, OpTestVector, OutputValue } from "@forge/worker";
import { beforeAll, describe, expect, test } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const manifestJson = JSON.parse(readFileSync(`${root}/manifest.json`, "utf8")) as PackManifest;
const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url)).replace(
  /\/$/,
  "",
);

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
const demoRecipe = (op: string, params: Record<string, unknown> = {}) => ({
  forge: 1,
  steps: [{ kind: "op", op, params }],
});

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
  createPackLoader({ core: createNodeProvider(coreRoot), packs: { demo: e } });

describe("the manifest (PACKS.md section 2.4)", () => {
  const known = (path: string): boolean => existsSync(`${root}/${path}`);
  const context = {
    dirName: "demo",
    packageName: (JSON.parse(readFileSync(`${root}/package.json`, "utf8")) as { name: string })
      .name,
    coreVocabs: readdirSync(`${coreRoot}/vocab`)
      .filter((f) => f.endsWith(".fth"))
      .map((f) => f.slice(0, -4)),
    packs: [],
    fileExists: known,
    fileSize: (p: string) => statSync(`${root}/${p}`).size,
  };

  test("validates: the schema and every check that needs only the manifest and the files", () => {
    const result = validateManifest(manifestJson, context);
    expect(result).toEqual({ ok: true, manifest: expect.anything(), problems: [] });
  });

  test("the pack is internal, asks for no capability and owns one kind and one vocabulary", () => {
    expect(manifestJson.channel).toBe("internal");
    expect(manifestJson.capabilities.effects).toEqual([]);
    expect(manifestJson.vocabularies).toEqual([{ name: "demo" }]);
    expect(manifestJson.kinds?.map((k) => k.name)).toEqual(["demo-tally"]);
  });

  test("the package exports what the registries and the page import", () => {
    const pkg = JSON.parse(readFileSync(`${root}/package.json`, "utf8")) as {
      name: string;
      exports: Record<string, unknown>;
    };
    expect(pkg.name).toBe("@forge/pack-demo");
    expect(Object.keys(pkg.exports).sort()).toEqual([
      "./catalogue.json",
      "./checks.json",
      "./help.json",
      "./page",
      "./worker",
    ]);
  });

  test("vocab-file: every vocabulary file is listed and every listed vocabulary has a file", () => {
    expect(readdirSync(`${root}/vocab`).filter((f) => f.endsWith(".fth"))).toEqual(["demo.fth"]);
    expect(readdirSync(`${root}/src/prims`).filter((f) => !f.includes(".test."))).toEqual([
      "demo.ts",
    ]);
  });
});

describe("the pack through the real loader and baker core, in node", () => {
  // `createNodePackProvider` reads the compiled primitive modules in `dist/prims`, as `packs:gen` does (PACKS.md section
  // 3.1), so the pack is built first. `dist` is not committed. This is also the check that the pack compiles.
  beforeAll(() => {
    const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
    execFileSync(process.execPath, [tsc, "-p", `${root}/tsconfig.build.json`], { cwd: root });
    expect(existsSync(`${root}/dist/prims/demo.js`)).toBe(true);
  }, 120_000);

  test("loads, is echoed in InitInfo, registers its kind and activates nothing it need not", async () => {
    const baker = createBakerCore({ packLoader: loaderOver(entry()) });
    const info = await baker.init({ packs: ["demo"] });
    expect(info.packs).toEqual(["demo"]);
    expect(info.vocabs).toContain("demo");
    expect(getExtKind("demo-tally")?.kind).toBe("demo-tally");
    await baker.dispose();
  });

  test("kind-registered: the worker entry registers exactly the kinds of the manifest", async () => {
    const pack = (await import("../src/worker.js")).default as WorkerPack;
    const registered: string[] = [];
    pack.registerKinds((k) => registered.push(k.kind));
    expect(registered.sort()).toEqual((manifestJson.kinds ?? []).map((k) => k.name).sort());
    expect(listExtKinds()).toContain("demo-tally");
  });

  test("with the pack off, its ops are not in the runtime", async () => {
    const baker = createBakerCore({ packLoader: loaderOver(entry()) });
    await baker.init({ vocabs: "all" });
    const r = await baker.bake(demoRecipe("demo:tally"), bytes("AAB"), { trust: "trusted" });
    expect(r.ok).toBe(false);
    await baker.dispose();
  });

  describe.each([
    ["the worker entry (import.meta.glob)", entry],
    ["createNodePackProvider over the built pack", nodeEntry],
  ])("%s", (_name, make) => {
    test("demo:tally bakes to a tally with a view", async () => {
      const baker = createBakerCore({ packLoader: loaderOver(make()) });
      await baker.init({ packs: ["demo"] });
      const r = await baker.bake(demoRecipe("demo:tally"), bytes("AAABBC"), { trust: "trusted" });
      expect(r).toMatchObject({
        ok: true,
        output: { kind: "ext", extKind: "demo-tally", text: "41=3,42=2,43=1", truncated: false },
      });
      const out = (r as Extract<BakeResult, { ok: true }>).output as Extract<
        OutputValue,
        { kind: "ext" }
      >;
      expect(out.view).toEqual({
        rows: [
          [0x41, 3],
          [0x42, 2],
          [0x43, 1],
        ],
        distinct: 3,
        total: 6,
      });
      await baker.dispose();
    });

    test("demo:merge adds the tally in its parameter, and a bad text is E_COERCE at the step", async () => {
      const baker = createBakerCore({ packLoader: loaderOver(make()) });
      await baker.init({ packs: ["demo"] });
      const good = await baker.bake(demoRecipe("demo:merge", { extra: "41=3,42=1" }), bytes("AB"), {
        trust: "trusted",
      });
      expect(good).toMatchObject({ ok: true, output: { kind: "ext", text: "41=4,42=2" } });
      const none = await baker.bake(demoRecipe("demo:merge"), bytes("AB"), { trust: "trusted" });
      expect(none).toMatchObject({ ok: true, output: { kind: "ext", text: "41=1,42=1" } });
      const bad = await baker.bake(demoRecipe("demo:merge", { extra: "41=3, 42=1" }), bytes("A"), {
        trust: "trusted",
      });
      expect(bad).toMatchObject({ ok: false, error: { code: "E_COERCE", path: "/steps/0" } });
      await baker.dispose();
    });
  });
});

describe("the vectors of the pack (PACKS.md section 10.3)", () => {
  test("every vector passes and every op of the pack has one", async () => {
    const loader = loaderOver(entry());
    const bundle = await loader.loadBundle("all", ["demo"]);
    const runtime = assembleRuntime(bundle);
    const catalogue = buildCatalogue(runtime, { onlyVocabs: ["demo"], warn: () => undefined });
    expect(catalogue.ops.map((o) => o.qname).sort()).toEqual(["demo:merge", "demo:tally"]);

    const baker: Baker = createBakerCore({ packLoader: loader });
    await baker.init({ packs: ["demo"] });
    const files: Record<string, OpTestVector[]> = {};
    for (const f of readdirSync(`${root}/vocab`).filter((n) => n.endsWith(".test.json"))) {
      files[f] = JSON.parse(readFileSync(`${root}/vocab/${f}`, "utf8")) as OpTestVector[];
    }
    expect(Object.keys(files)).toEqual(["demo.test.json"]);
    const report = await runOpVectors({ baker, catalogue, files });
    expect(report.failures).toEqual([]);
    expect(report.total).toBeGreaterThanOrEqual(10);
    expect(report.passed).toBe(report.total);
    expect(report.uncovered).toEqual([]);
    await baker.dispose();
  });

  test("the vector file holds only vectors of the vocabulary demo, and a bad-text case for the parameter", () => {
    const vectors = JSON.parse(
      readFileSync(`${root}/vocab/demo.test.json`, "utf8"),
    ) as OpTestVector[];
    expect(vectors.every((v) => v.op.startsWith("demo:"))).toBe(true);
    expect(vectors.some((v) => "error" in v.expect && v.expect.error === "E_COERCE")).toBe(true);
  });
});

describe("the page entry (viewer-missing, helper-missing)", () => {
  test("provides a viewer and a helper for every kind that says so, and only those", async () => {
    const page = (await import("../src/page.js")).default;
    const kinds = manifestJson.kinds ?? [];
    expect(Object.keys(page.viewers).sort()).toEqual(
      kinds.filter((k) => k.viewer).map((k) => k.name),
    );
    expect(Object.keys(page.helpers).sort()).toEqual(
      kinds.filter((k) => k.paramHelper).map((k) => k.name),
    );
    for (const k of kinds) {
      if (k.viewer) expect(page.viewers[k.name]?.().kind).toBe(k.name);
      if (k.paramHelper) expect(page.helpers[k.name]?.().kind).toBe(k.name);
    }
    expect(page.packApi).toBe(1);
  });

  test("the helper and the worker share one parser module", () => {
    const helper = readFileSync(`${root}/src/helper.ts`, "utf8");
    const kind = readFileSync(`${root}/src/kinds/demo-tally/kind.ts`, "utf8");
    expect(manifestJson.kinds?.[0]?.parser).toBe("src/kinds/demo-tally/parse.ts");
    expect(helper).toContain('"./kinds/demo-tally/parse.js"');
    expect(kind).toContain('"./parse.js"');
  });
});
