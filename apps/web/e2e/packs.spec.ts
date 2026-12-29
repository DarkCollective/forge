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

// Gate T3 (PACKS.md section 10.4): the demo pack under the production headers. This spec runs in the project `packs` of
// playwright.config.ts, against the build with `FORGE_PACKS_INTERNAL=1` (`npm run build:internal`), which serve-prod.mjs
// serves with exactly the headers of infra/site.tf. As everywhere in the suite, the `problems` fixture fails a test on any
// console error, failed request or `securitypolicyviolation`. The checks are numbered as in section 10.4.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { encodeShare } from "@forge/recipe";
import type { Recipe } from "@forge/recipe";
import type { Page } from "@playwright/test";
import { audit } from "./audit";
import { addOpByKeyboard, cards, expect, input, openApp, opSearch, tabTo, test } from "./fixtures";

const INTERNAL_DIST = fileURLToPath(new URL("../internal/dist/", import.meta.url));
const PROD_DIST = fileURLToPath(new URL("../dist/", import.meta.url));
const PROD_PORT = Number(process.env.FORGE_E2E_PORT ?? 4783);

const demoManifest = JSON.parse(
  readFileSync(new URL("../../../packs/demo/manifest.json", import.meta.url), "utf8"),
) as { name: string; description: string };

interface PackReport {
  packs: { id: string; chunks: { file: string; role: string }[] }[];
}
const report = JSON.parse(
  readFileSync(new URL("../reports/packs-internal.json", import.meta.url), "utf8"),
) as PackReport;

/** The URL paths of the chunks of a pack, from the size report of the internal build (`reports/packs-internal.json`). */
function chunksOf(id: string, role?: string): string[] {
  const pack = report.packs.find((p) => p.id === id);
  if (pack === undefined) throw new Error(`the report has no pack ${id}`);
  return pack.chunks
    .filter((c) => (role === undefined || c.role === role) && !c.file.includes("rolldown-runtime"))
    .map((c) => `/${c.file}`);
}
const DEMO_CHUNKS = chunksOf("demo");
const RELIX_CHUNKS = chunksOf("relix");

const THEMES = [
  ["Light", "light"],
  ["Dark", "dark"],
  ["High contrast", "contrast"],
] as const;

/** Every request of the page from now on: the URLs, and the paths of the same-origin ones. */
function trackRequests(page: Page): { paths: string[]; urls: string[] } {
  const seen = { paths: [] as string[], urls: [] as string[] };
  page.on("request", (r) => {
    seen.urls.push(r.url());
    if (r.url().startsWith("http")) seen.paths.push(new URL(r.url()).pathname);
  });
  return seen;
}

async function setTheme(page: Page, label: string, id: string): Promise<void> {
  await page.getByRole("button", { name: /^Theme/ }).click();
  await page.getByRole("menuitemradio", { name: label }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", id);
}

/** More menu, then Packs..., with the keyboard only. */
async function openPacksByKeyboard(page: Page): Promise<void> {
  await page.getByRole("button", { name: "More" }).focus();
  await page.keyboard.press("Enter");
  const item = page.getByRole("menuitem", { name: "Packs..." });
  await expect(item).toBeVisible();
  for (let i = 0; i < 20 && !(await item.evaluate((el) => el.matches(":focus"))); i++) {
    await page.keyboard.press("ArrowDown");
  }
  await expect(item).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("forge-packs-dialog dialog[open]")).toBeVisible();
}

const manager = (page: Page) => page.locator("forge-packs-dialog");
const demoRow = (page: Page) => page.locator("forge-packs-dialog li[data-pack=demo]");
const demoSwitch = (page: Page) => page.locator("forge-packs-dialog button[data-switch=demo]");

/** Turn the demo pack on in the manager, with the keyboard, and close the dialog. */
async function enableDemo(page: Page): Promise<void> {
  await openPacksByKeyboard(page);
  await tabTo(page, demoSwitch(page));
  await page.keyboard.press("Enter");
  await expect(demoRow(page)).toHaveAttribute("data-status", "on");
  await page.keyboard.press("Escape");
  await expect(page.locator("forge-packs-dialog dialog[open]")).toHaveCount(0);
}

const bars = (page: Page) => page.locator("forge-output .bars li");
const opRows = (page: Page, qname: string) =>
  page.locator(`forge-operations [role=option][title="${qname}"]`);

/** Search the operations pane for the op's name; the rows of that qualified name are then the matching locator. */
async function findOps(page: Page, qname: string): Promise<void> {
  await opSearch(page).fill(qname.slice(qname.indexOf(":") + 1));
}

async function storedPacks(page: Page): Promise<unknown> {
  return page.evaluate(
    () =>
      new Promise<unknown>((resolve) => {
        const open = indexedDB.open("forge");
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains("kv")) return resolve(null);
          const req = db.transaction("kv").objectStore("kv").get("packs");
          req.onsuccess = () => resolve(req.result?.value ?? null);
          req.onerror = () => resolve(null);
        };
        open.onerror = () => resolve(null);
      }),
  );
}

async function demoHash(): Promise<string> {
  const recipe = { forge: 1, steps: [{ kind: "op", op: "demo:tally" }] } as unknown as Recipe;
  const enc = await encodeShare({ recipe, input: new TextEncoder().encode("AAB") });
  if (!enc.ok) throw new Error(enc.error.message);
  return `#${enc.fragment}`;
}

// 1. Laziness ---------------------------------------------------------------------------------------------------------

test("1. at start-up with a fresh profile no request names a chunk of a pack, and no primitive chunk is fetched", async ({
  page,
}) => {
  expect(DEMO_CHUNKS.length).toBeGreaterThan(0);
  expect(RELIX_CHUNKS.length).toBeGreaterThan(0);
  const seen = trackRequests(page);
  await openApp(page);
  // let the lazy work that follows the first paint finish before reading the list
  await findOps(page, "base64:encode");
  await expect(opRows(page, "base64:encode").first()).toBeVisible();
  const chunks = seen.paths.filter((p) => /^\/assets\/.*\.js$/.test(p));
  for (const file of [...DEMO_CHUNKS, ...RELIX_CHUNKS]) expect(seen.paths).not.toContain(file);
  // the only JSON fetched is the core catalogue: no fragment of a pack
  expect(seen.paths.filter((p) => p.endsWith(".json"))).toHaveLength(1);
  // the primitive chunks are named after their vocabularies; with an empty recipe the closure is empty, so none loads
  const biggest = readdirSync(`${INTERNAL_DIST}assets`)
    .filter((f) => /^catalogue-.*\.json$/.test(f))
    .map((f) => ({ f, size: readFileSync(`${INTERNAL_DIST}assets/${f}`).length }))
    .sort((a, b) => b.size - a.size)[0]!.f;
  const core = JSON.parse(readFileSync(`${INTERNAL_DIST}assets/${biggest}`, "utf8")) as {
    vocabs: string[];
  };
  const vocabChunks = chunks.filter((p) => {
    const m = /^\/assets\/(.+)-[A-Za-z0-9_-]{8}\.js$/.exec(p);
    return m !== null && core.vocabs.includes(m[1]!);
  });
  // an empty recipe loads no primitive chunk of its own; the app may warm the two vocabularies that its own helpers use
  expect(core.vocabs.length).toBeGreaterThan(100);
  const loaded = vocabChunks
    .map((p) => /^\/assets\/(.+)-[A-Za-z0-9_-]{8}\.js$/.exec(p)![1]!)
    .sort();
  expect(
    loaded.filter((v) => v !== "base64" && v !== "regex"),
    "primitive chunks loaded at start-up",
  ).toEqual([]);
  // a recipe loads the chunk of its own closure, and only that
  await input(page).fill("Hi");
  await addOpByKeyboard(page, "md5 digest");
  await expect
    .poll(() => seen.paths.some((p) => /^\/assets\/md5-[A-Za-z0-9_-]+\.js$/.test(p)))
    .toBe(true);
  expect(seen.paths.some((p) => /^\/assets\/zip-[A-Za-z0-9_-]+\.js$/.test(p))).toBe(false);
  for (const file of [...DEMO_CHUNKS, ...RELIX_CHUNKS]) expect(seen.paths).not.toContain(file);
});

// 2. Enable -----------------------------------------------------------------------------------------------------------

test("2. enable through the manager by keyboard: no extra capabilities, the ops appear, the chunks load at the first run", async ({
  page,
}) => {
  await openApp(page);
  await findOps(page, "demo:tally");
  await expect(page.locator("forge-operations")).toContainText("No operations match");
  await expect(opRows(page, "demo:tally")).toHaveCount(0);

  const seen = trackRequests(page);
  await openPacksByKeyboard(page);
  await expect(manager(page).getByRole("heading", { name: "Packs", level: 2 })).toBeVisible();
  await expect(demoRow(page)).toContainText(demoManifest.name);
  await expect(demoRow(page)).toContainText(demoManifest.description);
  await expect(demoRow(page)).toContainText("No extra capabilities.");
  await expect(demoRow(page)).toHaveAttribute("data-status", "off");
  await tabTo(page, demoSwitch(page));
  await expect(demoSwitch(page)).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Space");
  await expect(demoRow(page)).toHaveAttribute("data-status", "on");
  await expect(demoSwitch(page)).toHaveAttribute("aria-checked", "true");
  await expect(manager(page).locator("li[data-pack=relix]")).toHaveAttribute("data-status", "off");
  await page.keyboard.press("Escape");

  // the ops appear in the operations pane
  await findOps(page, "demo:tally");
  await expect(opRows(page, "demo:tally").first()).toBeVisible();
  await findOps(page, "demo:merge");
  await expect(opRows(page, "demo:merge").first()).toBeVisible();
  // the catalogue fragment is a file of the build, not a data: URL (connect-src 'self' refuses those)
  expect(seen.urls.filter((u) => u.startsWith("data:"))).toEqual([]);
  expect(seen.paths.some((p) => /^\/assets\/catalogue-[A-Za-z0-9_-]+\.json$/.test(p))).toBe(true);
  // no chunk of the pack yet: it loads when the first op is baked
  for (const file of [...DEMO_CHUNKS, ...RELIX_CHUNKS]) expect(seen.paths).not.toContain(file);

  await input(page).fill("AAB");
  await addOpByKeyboard(page, "demo:tally");
  await expect(bars(page)).toHaveCount(2);
  // the worker entry, the primitive module and the page entry (the viewer and the helper) each load; the console worker's
  // copies of the entry and the primitives (a build of their own) do not
  for (const role of ["worker", "prims", "page"]) {
    expect(
      chunksOf("demo", role).some((f) => seen.paths.includes(f)),
      `a ${role} chunk of the demo pack`,
    ).toBe(true);
  }
  // the other pack stays off, and so does its code. A chunk that the report lists for both packs is shared code (the DOM
  // helpers of `@forge/packs/page`), which the demo pack loads for itself, so only the chunks that are relix's alone count
  const relixOnly = RELIX_CHUNKS.filter((f) => !DEMO_CHUNKS.includes(f));
  expect(relixOnly.length).toBeGreaterThan(0);
  for (const role of ["worker", "page"]) {
    const entry = new RegExp(`^/assets/${role}-`);
    expect(
      chunksOf("relix", role).some((f) => entry.test(f) && relixOnly.includes(f)),
      `the ${role} entry chunk of the relix pack is among its own`,
    ).toBe(true);
  }
  for (const file of relixOnly) expect(seen.paths).not.toContain(file);
});

// 3. Run --------------------------------------------------------------------------------------------------------------

test("3. demo:tally renders in the demo viewer; demo:merge has a helper with a live check, and bad text is E_COERCE", async ({
  page,
}) => {
  await openApp(page);
  await enableDemo(page);
  await input(page).fill("AAB");
  await addOpByKeyboard(page, "demo:tally");

  // the viewer: one bar for each byte value, built with the DOM API (no style attribute, which the CSP would refuse)
  await expect(bars(page)).toHaveCount(2);
  await expect(page.locator("forge-output .summary")).toHaveText("2 byte values, 3 bytes counted");
  await expect(bars(page).nth(0)).toHaveAttribute("aria-label", "41 (A): 2");
  await expect(bars(page).nth(1)).toHaveAttribute("aria-label", "42 (B): 1");
  await expect(page.locator("forge-output")).toContainText("byte tally");

  // demo:merge on its own: it takes the input as bytes
  await page.locator("forge-recipe").getByRole("button", { name: "Clear" }).click();
  await expect(cards(page)).toHaveCount(0);
  await addOpByKeyboard(page, "demo:merge");
  await page.keyboard.press("Alt+3");
  const field = page.locator("forge-param-form textarea.ext");
  const status = page.locator("forge-param-form .ext-status");
  await expect(field).toBeVisible();
  await field.fill("41=3,42=1");
  await expect(status).toContainText("Valid.");
  await expect(field).toHaveAttribute("aria-invalid", "false");
  await expect(bars(page)).toHaveCount(2);
  await expect(bars(page).nth(0)).toHaveAttribute("aria-label", "41 (A): 5");
  await expect(bars(page).nth(1)).toHaveAttribute("aria-label", "42 (B): 2");

  // a bad text: the helper says where, and the bake fails with E_COERCE at the step
  await field.fill("41=3,zz");
  await expect(status).toContainText("Check:");
  await expect(status).toContainText("expected a hex digit");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  const panel = page.locator("forge-output .error-panel");
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("E_COERCE");
  await expect(cards(page).first()).toHaveClass(/failed/);
  await expect(bars(page)).toHaveCount(0);
});

// 4. Persistence ------------------------------------------------------------------------------------------------------

test("4. the pack is still on after a reload; after Disable the workers are new and the ops are pack-not-enabled", async ({
  page,
}) => {
  const workers: string[] = [];
  page.on("worker", (w) => workers.push(w.url()));
  await openApp(page);
  await enableDemo(page);
  await input(page).fill("AAB");
  await addOpByKeyboard(page, "demo:tally");
  await expect(bars(page)).toHaveCount(2);
  expect(await storedPacks(page)).toMatchObject({ packs: { demo: { enabled: true } } });

  // a reload (once the link has the recipe): the pack is on, the recipe is valid, and the viewer renders again
  await expect.poll(() => page.evaluate(() => location.hash.length)).toBeGreaterThan(8);
  await page.reload();
  await expect(page.getByText(/\d+ operations/)).toBeVisible();
  await expect(cards(page)).toHaveCount(1);
  await expect(page.locator("forge-pack-banner .banner")).toHaveCount(0);
  await findOps(page, "demo:tally");
  await expect(opRows(page, "demo:tally").first()).toBeVisible();
  await input(page).fill("AAB");
  await expect(bars(page)).toHaveCount(2);
  await openPacksByKeyboard(page);
  await expect(demoRow(page)).toHaveAttribute("data-status", "on");
  await page.keyboard.press("Escape");

  // Disable: the pack is in use, so the manager asks first (the confirm button has the focus)
  const before = workers.length;
  await openPacksByKeyboard(page);
  await tabTo(page, demoSwitch(page));
  await page.keyboard.press("Enter");
  await expect(manager(page)).toContainText("1 step uses this pack.");
  await expect(page.locator("forge-packs-dialog button[data-confirm]")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(demoRow(page)).toHaveAttribute("data-status", "off");
  await page.keyboard.press("Escape");

  // the workers are new
  await expect.poll(() => workers.length).toBeGreaterThan(before);
  // the ops are pack-not-enabled, in the recipe and in the output pane; the viewer is gone and the step is kept
  const panel = page.locator("forge-output .error-panel");
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("pack-not-enabled");
  await expect(panel).toContainText("demo:tally");
  await expect(bars(page)).toHaveCount(0);
  await expect(cards(page)).toHaveCount(1);
  await findOps(page, "demo:tally");
  await expect(page.locator("forge-operations")).toContainText("No operations match");
  await expect(opRows(page, "demo:tally")).toHaveCount(0);
  expect(await storedPacks(page)).toMatchObject({ packs: { demo: { enabled: false } } });

  // it stays off after another reload: the link names the pack, so the page asks and does not turn it on by itself
  await page.reload();
  await expect(page.getByText(/\d+ operations/)).toBeVisible();
  await expect(page.locator("forge-pack-offer-dialog dialog[open]")).toBeVisible();
  expect(await storedPacks(page)).toMatchObject({ packs: { demo: { enabled: false } } });
});

// 5. The offer --------------------------------------------------------------------------------------------------------

test("5. a link that uses demo:tally opens with the offer, in any form, and enables nothing until the click", async ({
  page,
}) => {
  const hash = await demoHash();
  const offer = page.locator("forge-pack-offer-dialog dialog[open]");
  const dialog = page.locator("forge-pack-offer-dialog");
  const banner = page.locator("forge-pack-banner");

  // opened as the first page of a clean profile
  await openApp(page, hash);
  await expect(offer).toBeVisible();
  // the text comes from the manifest of the build
  await expect(
    dialog.getByRole("heading", { name: `This pipeline needs the ${demoManifest.name} pack` }),
  ).toBeVisible();
  await expect(dialog).toContainText(demoManifest.description);
  await expect(dialog).toContainText("No extra capabilities.");
  await expect(dialog.getByRole("button", { name: "Turn on and open" })).toBeFocused();
  expect(await storedPacks(page)).toBeNull();

  // not now: the recipe opens as it is and is not baked; the store is untouched
  await dialog.getByRole("button", { name: "Open without the pack" }).click();
  await expect(offer).toHaveCount(0);
  await expect(cards(page)).toHaveCount(1);
  await expect(banner).toContainText("1 step needs the Demo pack, which is off.");
  await expect(page.locator("forge-output .error-panel")).toContainText("pack-not-enabled");
  await expect(bars(page)).toHaveCount(0);
  expect(await storedPacks(page)).toBeNull();

  // the same link as a reload, and as a change of the hash in the open page: each asks again and changes nothing
  await page.reload();
  await expect(offer).toBeVisible();
  expect(await storedPacks(page)).toBeNull();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await page.evaluate(() => {
    location.hash = "#";
  });
  await page.evaluate((h) => {
    location.hash = h;
  }, hash);
  await expect(offer).toBeVisible();
  expect(await storedPacks(page)).toBeNull();
  await page.keyboard.press("Escape");
  await expect(offer).toHaveCount(0);
  expect(await storedPacks(page)).toBeNull();

  // only the click enables it
  await page.evaluate(() => {
    location.hash = "#";
  });
  await page.evaluate((h) => {
    location.hash = h;
  }, hash);
  await expect(offer).toBeVisible();
  await dialog.getByRole("button", { name: "Turn on and open" }).click();
  await expect(offer).toHaveCount(0);
  await expect(cards(page)).toHaveCount(1);
  await expect(bars(page)).toHaveCount(2);
  expect(await storedPacks(page)).toMatchObject({ packs: { demo: { enabled: true } } });
});

// 6. Production selection ---------------------------------------------------------------------------------------------

test("6. the production build has no demo pack and treats a link with a demo op as unknown-op", async ({
  browser,
}) => {
  // the files: no chunk or fragment of the production build names the demo pack, and its size report lists
  // stable packs only
  expect(existsSync(`${PROD_DIST}index.html`), "run `npm run build` first").toBe(true);
  const files = readdirSync(`${PROD_DIST}assets`).filter((f) => /\.(js|json)$/.test(f));
  for (const f of files) {
    const text = readFileSync(`${PROD_DIST}assets/${f}`, "utf8");
    expect(text.includes("demo-tally"), f).toBe(false);
    expect(text.includes("pack-demo"), f).toBe(false);
  }
  const prodReport = JSON.parse(
    readFileSync(new URL("../reports/packs.json", import.meta.url), "utf8"),
  ) as PackReport;
  // whichever stable packs this build has (relix, forge-packs packs): relix present, demo absent, ids unique and sorted
  const prodIds = prodReport.packs.map((p) => p.id);
  expect(prodIds).toContain("relix");
  expect(prodIds).not.toContain("demo");
  expect(new Set(prodIds).size).toBe(prodIds.length);
  expect(prodIds).toEqual([...prodIds].sort());

  // the app, served with the same headers, with a link that names a demo op
  const context = await browser.newContext({ baseURL: `http://127.0.0.1:${PROD_PORT}` });
  try {
    const page = await context.newPage();
    const problems: string[] = [];
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto("/" + (await demoHash()));
    await expect(page.getByText(/\d+ operations/)).toBeVisible();
    await expect(page.locator(".notice").first()).toBeVisible();
    await expect(page.locator("forge-pack-offer-dialog dialog[open]")).toHaveCount(0);
    await expect(page.locator("forge-pack-banner .banner")).toHaveCount(0);
    await expect(cards(page)).toHaveCount(0);
    expect(await storedPacks(page)).toBeNull();
    await page.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Packs..." }).click();
    // the manager lists the stable pack, off, and has no row for the demo pack
    const manager = page.locator("forge-packs-dialog");
    await expect(manager.locator("li[data-pack=relix]")).toHaveAttribute("data-status", "off");
    await expect(manager.locator("li[data-pack=demo]")).toHaveCount(0);
    expect(await storedPacks(page)).toBeNull();
    expect(problems).toEqual([]);
  } finally {
    await context.close();
  }
});

// 7. Headers ----------------------------------------------------------------------------------------------------------

test("7. the page is cross-origin isolated under the production CSP", async ({ page }) => {
  const response = await page.goto("/");
  const headers = response?.headers() ?? {};
  expect(headers["content-security-policy"]).toContain("connect-src 'self'");
  expect(headers["cross-origin-opener-policy"]).toBe("same-origin");
  expect(headers["cross-origin-embedder-policy"]).toBe("require-corp");
  await expect(page.getByText(/\d+ operations/)).toBeVisible();
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
});

for (const [label, id] of THEMES) {
  test(`7. axe passes on the pack manager (off, then on) and on the offer, ${id} theme`, async ({
    page,
  }) => {
    await openApp(page);
    await setTheme(page, label, id);
    await openPacksByKeyboard(page);
    await expect(demoRow(page)).toHaveAttribute("data-status", "off");
    await audit(page, `${id} pack manager, packs off`);
    await tabTo(page, demoSwitch(page));
    await page.keyboard.press("Enter");
    await expect(demoRow(page)).toHaveAttribute("data-status", "on");
    await audit(page, `${id} pack manager, demo on`);
    await page.keyboard.press("Escape");

    // the offer: a link that uses the pack, opened with the pack off (a clean store)
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const open = indexedDB.open("forge");
          open.onsuccess = () => {
            const tx = open.result.transaction("kv", "readwrite");
            tx.objectStore("kv").delete("packs");
            tx.oncomplete = () => resolve();
          };
        }),
    );
    await page.goto("/about/");
    await page.goto("/" + (await demoHash()));
    await expect(page.getByText(/\d+ operations/)).toBeVisible();
    await expect(page.locator("forge-pack-offer-dialog dialog[open]")).toBeVisible();
    await audit(page, `${id} pack offer`);
  });
}
