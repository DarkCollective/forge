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
 * The relix pack's manifest and entries (PACKS.md section 2.4; work package R13). The manifest passes the checks that need
 * only it and the files, the engine file is the one the manifest hashes and is under its ceiling, the worker entry registers
 * the kinds the manifest owns and loads nothing, and the page entry provides what the kinds ask for. What needs the
 * assembled vocabulary (`vocab/relix.fth`, which R3 completes) is not tested here.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { validateManifest } from "@forge/packs";
import type { PackManifest } from "@forge/packs";
import type { WorkerPack } from "@forge/ops";
import { describe, expect, test } from "vitest";
import { ENGINE_VERSION, PRIMITIVE_VERSION, engineIfLoaded } from "../src/engine.js";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url)).replace(
  /\/$/,
  "",
);
const manifestJson = JSON.parse(readFileSync(`${root}/manifest.json`, "utf8")) as PackManifest;
const engineBytes = readFileSync(`${root}/engine/relix-web.mjs`);

describe("the manifest", () => {
  const context = {
    dirName: "relix",
    packageName: (JSON.parse(readFileSync(`${root}/package.json`, "utf8")) as { name: string })
      .name,
    coreVocabs: readdirSync(`${coreRoot}/vocab`)
      .filter((f) => f.endsWith(".fth"))
      .map((f) => f.slice(0, -4)),
    packs: [],
    fileExists: (p: string) => existsSync(`${root}/${p}`),
    fileSize: (p: string) => statSync(`${root}/${p}`).size,
  };

  test("validates: the schema and every check that needs only the manifest and the files", () => {
    expect(validateManifest(manifestJson, context)).toEqual({
      ok: true,
      manifest: expect.anything(),
      problems: [],
    });
  });

  test("PACKS.md section 2.5: one vocabulary, the kinds relation and relix-expr, the two conversions, no effects", () => {
    expect(manifestJson.id).toBe("relix");
    expect(manifestJson.vocabularies).toEqual([{ name: "relix" }]);
    expect(manifestJson.kinds?.map((k) => [k.name, k.viewer, k.paramHelper])).toEqual([
      ["relation", true, false],
      ["relix-expr", false, true],
    ]);
    expect(manifestJson.kinds?.[1]?.parser).toBe("src/kinds/relix-expr/shape.ts");
    expect(manifestJson.conversions).toEqual([
      { from: "table", to: "relation", op: "relix:from" },
      { from: "relation", to: "table", op: "relix:run", atEnd: true },
    ]);
    expect(manifestJson.capabilities.effects).toEqual([]);
    expect(manifestJson.requires).toEqual({ packApi: 1 });
  });

  test("the channel is stable (owner decision 2026-12-07, RELIX.md RQ11): the pack ships in the production build, off by default", () => {
    expect(manifestJson.channel).toBe("stable");
  });

  test("externalCode names the engine file, its SHA-256, its version and every primitive of the pack", () => {
    const [engine] = manifestJson.externalCode ?? [];
    expect(manifestJson.externalCode).toHaveLength(1);
    expect(engine).toMatchObject({
      id: "relix-web",
      path: "engine/relix-web.mjs",
      licence: "Apache-2.0",
      maxGzip: 3_000_000,
      primitives: "*",
    });
    // external-sha: the file at the path hashes to the manifest's value.
    expect(createHash("sha256").update(engineBytes).digest("hex")).toBe(engine?.sha256);
    // The version rule's string, held equal to the constant that the primitives carry (PACKS.md section 5.5).
    expect(engine?.version).toBe(ENGINE_VERSION);
    expect(PRIMITIVE_VERSION).toContain(engine?.version);
    // The ceiling is on the engine chunk alone, at gzip level 9, as `npm run size` measures it.
    expect(gzipSync(engineBytes, { level: 9 }).length).toBeLessThanOrEqual(engine?.maxGzip ?? 0);
  });

  test("the engine reports the engine release that the version string names", async () => {
    const engine = (await import("../engine/relix-web.mjs")).default;
    expect(ENGINE_VERSION.startsWith(`${engine.version()}+web.`)).toBe(true);
  });

  test("the NOTICE names Relix, relix-web and the relix-core version, and is not empty", () => {
    const notice = readFileSync(`${root}/NOTICE`, "utf8");
    expect(notice).toContain("Relix");
    expect(notice).toContain("relix-web 1.0.0-rc13+web.2");
    expect(notice).toContain("relix-core 1.0.0-rc13");
    expect(notice).toContain("TeaVM");
  });

  test("the package exports what the registries and the page import", () => {
    const pkg = JSON.parse(readFileSync(`${root}/package.json`, "utf8")) as {
      name: string;
      exports: Record<string, unknown>;
    };
    expect(pkg.name).toBe("@forge/pack-relix");
    expect(Object.keys(pkg.exports).sort()).toEqual([
      "./catalogue.json",
      "./checks.json",
      "./help.json",
      "./logo.webp",
      "./page",
      "./worker",
    ]);
  });

  test("the manifest names the Relix website and a logo file that the package ships", () => {
    const m = JSON.parse(readFileSync(`${root}/manifest.json`, "utf8")) as {
      homepage: string;
      logo: string;
    };
    expect(m.homepage).toBe("https://relix.darkcollective.com");
    expect(m.logo).toBe("logo.webp");
    expect(readFileSync(`${root}/${m.logo}`).length).toBeLessThanOrEqual(16384);
  });

  test("lint and Prettier skip the engine file, and Prettier checks the declaration beside it", () => {
    const repo = `${root}/../..`;
    expect(readFileSync(`${repo}/.prettierignore`, "utf8")).toContain("packs/relix/engine/*.mjs");
    expect(readFileSync(`${repo}/eslint.config.js`, "utf8")).toContain("packs/relix/engine/*.mjs");
  });
});

describe("the worker entry", () => {
  test("kind-registered: it registers exactly the kinds of the manifest", async () => {
    const pack = (await import("../src/worker.js")).default as WorkerPack;
    const registered: string[] = [];
    pack.registerKinds((k) => registered.push(k.kind));
    expect(registered.sort()).toEqual((manifestJson.kinds ?? []).map((k) => k.name).sort());
    expect(pack.packApi).toBe(1);
  });

  test("importing it and activating it do not load the engine", async () => {
    const pack = (await import("../src/worker.js")).default as WorkerPack;
    const hooks: unknown[] = [];
    await pack.activate?.({
      runtime: undefined as never,
      catalogue: undefined as never,
      enabledPacks: ["relix"],
      onBake: (start) => void hooks.push(start),
    });
    expect(hooks).toHaveLength(1);
    expect(engineIfLoaded()).toBeNull();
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
    expect(page.packApi).toBe(1);
  });
});
