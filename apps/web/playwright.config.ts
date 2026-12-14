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
import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

// The server and the specs agree on one port (the specs use baseURL). It is 4783 unless FORGE_E2E_PORT names another,
// which parallel worktrees need: with a shared port, two runs would test each other's build.
// The config always starts its own servers. A busy port is an error ("already used"), never a silent reuse of whatever
// is listening there. Reuse is opt-in with FORGE_E2E_REUSE=1, and only when you know the running server serves this
// checkout's build.
const REUSE_SERVER = process.env.FORGE_E2E_REUSE === "1";
const PORT = Number(process.env.FORGE_E2E_PORT ?? 4783);

// The second build (PACKS.md section 3.6): the app with the internal packs (`npm run build:internal`, in
// `internal/dist`) is served on a second port with the same production headers, and the project `packs` runs against it.
// Each spec runs against the build it is for: `packs.spec.ts` and `packs-offer.spec.ts` against the internal build,
// everything else against the production one (the production build has no packs, and `packs-manager.spec.ts` tests that).
// The project exists when the internal build does, and always in CI, where a missing build is then an error.
const PACKS_PORT = Number(process.env.FORGE_E2E_PACKS_PORT ?? PORT + 100);
const PACKS_DIST = "internal/dist";
const WITH_PACKS =
  process.env.CI !== undefined ||
  existsSync(new URL(`./${PACKS_DIST}/index.html`, import.meta.url));
const PACKS_SPECS = /(packs(-offer)?|relix-field|relix-schema)\.spec\.ts$/;

// FORGE_E2E_CHROMIUM names a Chromium executable to launch instead of the browser Playwright installed. It is for
// containers where the pinned Playwright's browser build is absent. Unset, the chromium project is exactly as in CI.
const CHROMIUM = process.env.FORGE_E2E_CHROMIUM;

export default defineConfig({
  testDir: "./e2e",
  testMatch: /.*\.spec\.ts/,
  fullyParallel: true,
  workers: process.env.CI ? 2 : undefined,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      testIgnore: /(packs|relix-field|relix-schema)\.spec\.ts$/,
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1400, height: 900 },
        ...(CHROMIUM ? { launchOptions: { executablePath: CHROMIUM } } : {}),
      },
    },
    ...(WITH_PACKS
      ? [
          {
            name: "packs",
            testMatch: PACKS_SPECS,
            use: {
              ...devices["Desktop Chrome"],
              baseURL: `http://127.0.0.1:${PACKS_PORT}`,
              viewport: { width: 1400, height: 900 },
              ...(CHROMIUM ? { launchOptions: { executablePath: CHROMIUM } } : {}),
            },
          },
        ]
      : []),
  ],
  webServer: [
    {
      command: `node scripts/serve-prod.mjs ${PORT}`,
      url: `http://127.0.0.1:${PORT}/`,
      reuseExistingServer: REUSE_SERVER,
      timeout: 20_000,
    },
    ...(WITH_PACKS
      ? [
          {
            command: `node scripts/serve-prod.mjs ${PACKS_PORT} --dist ${PACKS_DIST}`,
            url: `http://127.0.0.1:${PACKS_PORT}/`,
            reuseExistingServer: REUSE_SERVER,
            timeout: 20_000,
          },
        ]
      : []),
  ],
});
