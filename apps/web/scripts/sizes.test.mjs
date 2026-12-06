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

// The size gates of `npm run size` and `npm run size:internal` (PACKS.md sections 2.4 and 3.5). A breach must fail, so
// each limit is exercised with a value over it and one under it. Fixtures are written inside this directory, never in
// the system temporary directory, and removed afterwards.
/* global process */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { packFindings } from "./pack-sizes.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const SCRIPTS = here;
const CHECK_SIZE = join(SCRIPTS, "check-size.mjs");
const PACK_SIZES = join(SCRIPTS, "pack-sizes.mjs");

let work;
beforeAll(() => {
  work = mkdtempSync(join(here, ".fixtures-"));
});
afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

const run = (script, args) =>
  spawnSync(process.execPath, [script, ...args], { encoding: "utf8", cwd: join(here, "..") });

// A report entry in the shape `forgePacks()` writes (PACKS.md section 3.5), with sizes in bytes.
const pack = (over = {}) => ({
  id: "demo",
  chunks: [],
  total: 1000,
  worker: 500,
  page: 500,
  budget: { total: 2000, worker: 1000, page: 1000 },
  ...over,
});
const report = (...packs) => ({ format: 1, packs });
const manifests = (externalCode) => new Map([["demo", { id: "demo", externalCode }]]);
const engine = (gzip) => ({ file: "assets/engine.js", role: "engine", raw: gzip * 2, gzip });
const EXTERNAL = [{ id: "relix-web", maxGzip: 3000 }];

describe("packFindings: the budgets of PACKS.md section 3.5", () => {
  test("a pack within every budget has no findings", () => {
    expect(packFindings(report(pack()), manifests())).toEqual([]);
  });

  test("a total over its budget is a budget-exceeded finding", () => {
    const f = packFindings(report(pack({ total: 2001 })), manifests());
    expect(f).toHaveLength(1);
    expect(f[0]).toMatch(/total/);
    expect(f[0]).toMatch(/budget-exceeded/);
  });

  test("a total exactly at its budget passes", () => {
    expect(packFindings(report(pack({ total: 2000 })), manifests())).toEqual([]);
  });

  test("a worker or a page over its budget is a finding of its own", () => {
    expect(packFindings(report(pack({ worker: 1001 })), manifests())[0]).toMatch(/worker/);
    expect(packFindings(report(pack({ page: 1001 })), manifests())[0]).toMatch(/page/);
  });

  test("a budget without worker or page checks the total alone", () => {
    const p = pack({ worker: 99_000, page: 99_000, budget: { total: 2000 } });
    expect(packFindings(report(p), manifests())).toEqual([]);
  });

  test("a pack with no manifest is a finding, since its limits cannot be read", () => {
    const f = packFindings(report(pack()), new Map());
    expect(f).toHaveLength(1);
    expect(f[0]).toMatch(/no manifest/);
  });
});

describe("packFindings: the externalCode ceiling of PACKS.md section 3.5", () => {
  test("an engine chunk over maxGzip is a externalCode.maxGzip finding", () => {
    const f = packFindings(report(pack({ chunks: [engine(3001)] })), manifests(EXTERNAL));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatch(/externalCode\.maxGzip/);
  });

  test("an engine chunk exactly at maxGzip passes", () => {
    expect(packFindings(report(pack({ chunks: [engine(3000)] })), manifests(EXTERNAL))).toEqual([]);
  });

  test("the engine chunks are summed before the ceiling is applied", () => {
    const chunks = [engine(2000), { ...engine(1500), file: "assets/engine-2.js" }];
    const f = packFindings(report(pack({ chunks })), manifests(EXTERNAL));
    expect(f.some((m) => /externalCode\.maxGzip/.test(m))).toBe(true);
  });

  test("the ceiling reads the engine chunk alone, not the total", () => {
    const chunks = [{ file: "assets/p.js", role: "prims", raw: 9000, gzip: 9000 }, engine(2000)];
    const p = pack({ chunks, total: 2000, budget: { total: 99_000 } });
    expect(packFindings(report(p), manifests(EXTERNAL))).toEqual([]);
  });

  test("a declared ceiling with no engine chunk in the build cannot be checked, so it is a finding", () => {
    const f = packFindings(report(pack()), manifests(EXTERNAL));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatch(/no engine chunk/);
  });

  test("a pack without externalCode has no ceiling to apply", () => {
    expect(packFindings(report(pack({ chunks: [engine(99_000)] })), manifests())).toEqual([]);
  });
});

// The gate as CI runs it: `npm run size` calls pack-sizes.mjs on the production report.
describe("pack-sizes.mjs as a command", () => {
  const write = (name, body) => {
    const path = join(work, name);
    writeFileSync(path, JSON.stringify(body));
    return path;
  };

  test("exits 0 and names the pack when every pack is within budget", () => {
    const r = run(PACK_SIZES, [write("ok.json", report(pack({ id: "demo" })))]);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/pack demo/);
    expect(r.stdout).toMatch(/every pack within budget/);
  });

  test("exits 1 with a budget-exceeded message when a budget is breached", () => {
    const r = run(PACK_SIZES, [write("over.json", report(pack({ total: 2001 })))]);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/budget-exceeded/);
  });

  test("exits 0 for the production report, which has no packs", () => {
    const r = run(PACK_SIZES, [write("none.json", { format: 1, packs: [] })]);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/no packs/);
  });

  test("exits 1 when the report is missing", () => {
    const r = run(PACK_SIZES, [join(work, "missing.json")]);
    expect(r.status).toBe(1);
  });
});

// The core gate (PLAN section 6): the counted total is what the entry graph loads eagerly.
describe("check-size.mjs as a command", () => {
  // Incompressible text: base64 of random bytes gzips to about three quarters of its size, so 600 kB of bytes is well
  // over the 250 kB budget.
  const big = () => randomBytes(600_000).toString("base64");

  // `files` maps an asset name to its source. The entry is assets/main.js.
  const makeDist = (name, files) => {
    const dist = join(work, name);
    mkdirSync(join(dist, "assets"), { recursive: true });
    writeFileSync(
      join(dist, "index.html"),
      '<!doctype html><script type="module" src="/assets/main.js"></script>\n',
    );
    for (const [file, body] of Object.entries(files)) {
      writeFileSync(join(dist, "assets", file), body);
    }
    return dist;
  };

  test("exits 0 for a small core", () => {
    const dist = makeDist("core-small", { "main.js": "export const x = 1;\n" });
    const r = run(CHECK_SIZE, ["--dist", dist]);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/within budget/);
  });

  test("exits 1 when the entry chunk is over the 250 kB budget", () => {
    const dist = makeDist("core-over", { "main.js": big() });
    const r = run(CHECK_SIZE, ["--dist", dist]);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/over budget/);
  });

  test("a registry the entry imports statically counts toward the core budget", () => {
    const dist = makeDist("glue-static", { "main.js": 'import "./glue.js";\n', "glue.js": big() });
    expect(run(CHECK_SIZE, ["--dist", dist]).status).toBe(1);
  });

  test("a registry reached only by dynamic import is lazy and does not count", () => {
    const dist = makeDist("glue-lazy", {
      "main.js": 'export const load = () => import("./glue.js");\n',
      "glue.js": big(),
    });
    expect(run(CHECK_SIZE, ["--dist", dist]).status).toBe(0);
  });
});
