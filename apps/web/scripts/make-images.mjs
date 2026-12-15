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

/* global console, URL */
// Draws the two pictures that other sites show for Forge: public/og-image.png (1200 x 630, the preview of a shared link)
// and public/apple-touch-icon.png (180 x 180, the icon of a bookmark on an iPhone). Both come from public/favicon.svg and
// the brand colour in it, drawn by Chromium through Playwright (already a dev dependency of this app), and the PNGs are
// committed: the build never runs this. Run it after a change to the favicon or the wording below:
//   node apps/web/scripts/make-images.mjs
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const publicDir = fileURLToPath(new URL("../public/", import.meta.url));
const favicon = readFileSync(`${publicDir}favicon.svg`, "utf8");

// The favicon is a rounded square with a white anvil and a spark. The glyph is its paths; the brand colour is the fill of its rect.
const brand = /<rect[^>]*fill="(#[0-9a-f]{6})"/i.exec(favicon)?.[1];
const glyph = favicon.match(/<path[^>]*\/>/g)?.join("") ?? "";
if (brand === undefined || glyph === "")
  throw new Error("make-images: favicon.svg has an unexpected shape");

const TAGLINE = "Codes, ciphers and data encodings, in your browser.";

// The icon has no rounded corners or transparency: the phone rounds it and fills any gap with black.
const touchIcon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="180" height="180"><rect width="32" height="32" fill="${brand}"/><g transform="translate(16 16) scale(0.78) translate(-16 -16)">${glyph}</g></svg>`;

const card = `<!doctype html><html><head><meta charset="utf-8"><style>
  html, body { margin: 0; }
  body { width: 1200px; height: 630px; background: ${brand}; color: #fff; position: relative; overflow: hidden;
    font-family: "Helvetica Neue", Helvetica, Arial, sans-serif; }
  .mark { position: absolute; left: 90px; top: 165px; width: 280px; height: 280px; }
  .text { position: absolute; left: 430px; top: 170px; right: 70px; }
  h1 { margin: 0; font-size: 150px; line-height: 1; font-weight: 700; letter-spacing: -2px; }
  p { margin: 28px 0 0; font-size: 44px; line-height: 1.25; font-weight: 500; }
  .url { position: absolute; left: 90px; bottom: 56px; font-size: 30px; letter-spacing: 1px; opacity: 0.9; }
  .rule { position: absolute; left: 90px; right: 90px; bottom: 120px; height: 3px; background: #fff; opacity: 0.35; }
</style></head><body>
  <svg class="mark" viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg">${glyph}</svg>
  <div class="text"><h1>Forge</h1><p>${TAGLINE}</p></div>
  <div class="rule"></div><div class="url">forge.darkcollective.com</div>
</body></html>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 630 },
    deviceScaleFactor: 1,
  });
  await page.setContent(card);
  writeFileSync(`${publicDir}og-image.png`, await page.screenshot({ type: "png" }));
  await page.setViewportSize({ width: 180, height: 180 });
  await page.setContent(`<!doctype html><html><body style="margin:0">${touchIcon}</body></html>`);
  writeFileSync(`${publicDir}apple-touch-icon.png`, await page.screenshot({ type: "png" }));
} finally {
  await browser.close();
}
for (const name of ["og-image.png", "apple-touch-icon.png"]) {
  console.log(`${name}: ${statSync(`${publicDir}${name}`).size} bytes`);
}
