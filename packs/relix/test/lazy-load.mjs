// Copyright 2026 Darkcollective, LLC
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.
//
// The lazy-load check of work package R13 (RELIX.md section 1.5, PACKS.md section 3.4): under the production headers, a bake
// Worker that has the relix pack enabled does not fetch the engine at start-up, fetches it once on the first primitive that
// needs it, and violates no part of the CSP.
//
// It bundles the pack's real worker entry and engine module with Vite (test/lazy) into apps/web/dist/_relix-lazy, serves
// apps/web/dist with `node apps/web/scripts/serve-prod.mjs` (the CSP is read from infra/site.tf there), drives Chromium, and
// removes what it added. The pack is not in the production build while its channel is internal, so this is the way to see
// it load. Needs `npm run build` first (serve-prod serves apps/web/dist) and FORGE_E2E_CHROMIUM for a Chromium executable.
//
//   node packs/relix/test/lazy-load.mjs            (port 4795, or PORT)
/* global console, process, window, URL */
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { chromium } from "@playwright/test";
import { build } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..", "..");
const dist = join(repo, "apps", "web", "dist");
const out = join(dist, "_relix-lazy");
const port = Number(process.env.PORT ?? 4795);
const base = `http://127.0.0.1:${port}`;

if (!existsSync(join(dist, "index.html"))) {
  console.error("lazy-load: apps/web/dist is missing; run `npm run build` first");
  process.exit(1);
}

let server = null;
let failed = false;
const check = (ok, text) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) failed = true;
};

try {
  await build({
    root: join(here, "lazy"),
    base: "./",
    logLevel: "warn",
    worker: { format: "es" },
    build: { outDir: out, emptyOutDir: true, reportCompressedSize: false, target: "es2022" },
  });
  const assets = readdirSync(join(out, "assets")).filter((f) => f.endsWith(".js"));
  const sizes = assets.map((f) => {
    const bytes = readFileSync(join(out, "assets", f));
    return { file: f, raw: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length };
  });
  const engine = sizes.reduce((a, b) => (b.raw > a.raw ? b : a));
  console.log("chunks:", JSON.stringify(sizes));
  check(
    engine.raw > 5_000_000,
    `the engine is one chunk of its own: ${engine.file} (${engine.raw} bytes, ${engine.gzip} gzip)`,
  );
  check(
    engine.gzip <= 3_000_000,
    "the engine chunk is under the externalCode ceiling of 3,000,000 gzip",
  );

  server = spawn(
    process.execPath,
    [join(repo, "apps", "web", "scripts", "serve-prod.mjs"), String(port)],
    {
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  await new Promise((resolve, reject) => {
    server.stdout.once("data", resolve);
    server.once("exit", () => reject(new Error("serve-prod exited")));
  });

  const browser = await chromium.launch({
    ...(process.env.FORGE_E2E_CHROMIUM ? { executablePath: process.env.FORGE_E2E_CHROMIUM } : {}),
  });
  try {
    const context = await browser.newContext();
    const requests = [];
    context.on("request", (r) => requests.push(new URL(r.url()).pathname));
    const responses = new Map();
    context.on("response", (r) => responses.set(new URL(r.url()).pathname, r));
    const consoleErrors = [];
    const page = await context.newPage();
    page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
    page.on("pageerror", (e) => consoleErrors.push(String(e)));

    await page.goto(`${base}/_relix-lazy/index.html`);
    await page.waitForFunction(() => window.__ready === true);
    check(
      await page.evaluate(() => window.__harness.isolated()),
      "the page is cross-origin isolated (the production headers)",
    );
    const init = await page.evaluate(() => window.__harness.init());
    const enginePath = `/_relix-lazy/assets/${engine.file}`;
    check(
      init.engineLoaded === false,
      "start-up (registerKinds, activate): the engine is not loaded",
    );
    check(!requests.includes(enginePath), `start-up did not fetch ${enginePath}`);
    const startup = requests.filter((p) => p.endsWith(".js")).length;
    console.log(
      `start-up fetched ${startup} script(s): ${requests.filter((p) => p.endsWith(".js")).join(", ")}`,
    );

    const first = await page.evaluate(() => window.__harness.run());
    check(
      first.version === "1.0.0-rc13",
      `the first engine call loads it and runs a query (engine ${first.version}, load ${Math.round(first.loadMs)} ms)`,
    );
    check(first.answer.ok === true, "the query answers ok");
    check(
      requests.filter((p) => p === enginePath).length === 1,
      "the engine chunk was fetched exactly once, on that call",
    );
    const res = responses.get(enginePath);
    check(res?.status() === 200, "the engine chunk answered 200");
    check(
      (res?.headers()["content-type"] ?? "").startsWith("text/javascript"),
      "it was served as JavaScript",
    );
    check(
      Boolean(res?.headers()["content-security-policy"]?.includes("script-src 'self'")),
      "under the production CSP (script-src 'self')",
    );
    await page.evaluate(() => window.__harness.run());
    check(
      requests.filter((p) => p === enginePath).length === 1,
      "a second call does not fetch it again",
    );

    const violations = await page.evaluate(() => window.__harness.violations());
    check(violations.length === 0, `no CSP violation (${JSON.stringify(violations)})`);
    check(consoleErrors.length === 0, `no console error (${JSON.stringify(consoleErrors)})`);
  } finally {
    await browser.close();
  }
} catch (e) {
  console.error(e);
  failed = true;
} finally {
  server?.kill();
  rmSync(out, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
