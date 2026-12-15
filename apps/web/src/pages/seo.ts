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
// The search and sharing tags of a page's head (UI.md section 8.5): Open Graph, Twitter card, theme colour and the
// touch icon. One function builds them for every kind of page, so a generated page (operations, examples, packs, guides:
// fillTemplate) and a hand-written one (vite.seo.ts reads its title, description and canonical link) cannot drift apart.
// Pure: no I/O, and nothing read from the clock or the environment.
import { escapeText } from "./html.js";

export const SITE_ORIGIN = "https://forge.darkcollective.com";
export const SITE_NAME = "Forge";
/** The picture of a shared link: public/og-image.png, 1200 x 630 (apps/web/scripts/make-images.mjs draws it). */
export const OG_IMAGE_PATH = "/og-image.png";
export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;
export const OG_IMAGE_ALT = "Forge: codes, ciphers and data encodings in your browser";
/** The touch icon: public/apple-touch-icon.png, 180 x 180. */
export const APPLE_TOUCH_ICON_PATH = "/apple-touch-icon.png";
/** The browser bar colours: --bg of the light and the dark theme in src/styles/tokens.css. */
export const THEME_COLOR_LIGHT = "#f4f1ea";
export const THEME_COLOR_DARK = "#121417";

export interface SeoParts {
  readonly title: string;
  readonly description: string;
  /** The absolute URL of the page. */
  readonly canonical: string;
  /** Open Graph type: the home page is a "website", every other page an "article". */
  readonly type?: "website" | "article";
}

/** The marker of a head that has these tags already, so that a page is never given them twice. */
export const SEO_MARKER = 'property="og:title"';

/** The tags, one per line, ready to be put into a head. Text is escaped here. */
export function seoTags(parts: SeoParts): string {
  const e = escapeText;
  const meta = (key: "name" | "property", name: string, content: string | number): string =>
    `<meta ${key}="${name}" content="${e(String(content))}" />`;
  const image = `${SITE_ORIGIN}${OG_IMAGE_PATH}`;
  return [
    `<meta name="theme-color" content="${THEME_COLOR_LIGHT}" media="(prefers-color-scheme: light)" />`,
    `<meta name="theme-color" content="${THEME_COLOR_DARK}" media="(prefers-color-scheme: dark)" />`,
    `<link rel="apple-touch-icon" href="${APPLE_TOUCH_ICON_PATH}" sizes="180x180" />`,
    meta("property", "og:type", parts.type ?? "article"),
    meta("property", "og:site_name", SITE_NAME),
    meta("property", "og:locale", "en_US"),
    meta("property", "og:title", parts.title),
    meta("property", "og:description", parts.description),
    meta("property", "og:url", parts.canonical),
    meta("property", "og:image", image),
    meta("property", "og:image:type", "image/png"),
    meta("property", "og:image:width", OG_IMAGE_WIDTH),
    meta("property", "og:image:height", OG_IMAGE_HEIGHT),
    meta("property", "og:image:alt", OG_IMAGE_ALT),
    meta("name", "twitter:card", "summary_large_image"),
    meta("name", "twitter:title", parts.title),
    meta("name", "twitter:description", parts.description),
    meta("name", "twitter:image", image),
    meta("name", "twitter:image:alt", OG_IMAGE_ALT),
  ].join("\n    ");
}

/** The head lines every generated page has: title, description, canonical link and the tags above. */
export function headTags(parts: SeoParts): string {
  return [
    `<title>${escapeText(parts.title)}</title>`,
    `<meta name="description" content="${escapeText(parts.description)}" />`,
    `<link rel="canonical" href="${escapeText(parts.canonical)}" />`,
    seoTags(parts),
  ].join("\n    ");
}

const ENTITIES: Readonly<Record<string, string>> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&#96;": "`",
};
const unescapeText = (s: string): string =>
  s.replace(/&(?:amp|lt|gt|quot|#39|#96);/g, (m) => ENTITIES[m] ?? m);

/** The title, the description and the canonical URL that a hand-written page's head has, or null when it has no canonical link. */
export function readHead(html: string): SeoParts | null {
  const head = /<head[\s\S]*?<\/head>/.exec(html)?.[0] ?? "";
  const title = /<title>([\s\S]*?)<\/title>/.exec(head)?.[1];
  const canonical = /<link\s[^>]*?rel="canonical"[^>]*?href="([^"]*)"/.exec(head)?.[1];
  const description = /<meta\s[^>]*?name="description"[^>]*?content="([^"]*)"/.exec(head)?.[1];
  if (title === undefined || canonical === undefined || description === undefined) return null;
  const url = unescapeText(canonical);
  return {
    title: unescapeText(title.trim()),
    description: unescapeText(description),
    canonical: url,
    type: url === `${SITE_ORIGIN}/` ? "website" : "article",
  };
}

/** The page with the tags added after its canonical link; a page that has them, or has no canonical link, is returned as it is. */
export function addSeoTags(html: string): string {
  if (html.includes(SEO_MARKER)) return html;
  const parts = readHead(html);
  if (parts === null) return html;
  const link = /<link\s[^>]*?rel="canonical"[^>]*?\/?>/.exec(html);
  if (link === null) return html;
  const at = link.index + link[0].length;
  return `${html.slice(0, at)}\n    ${seoTags(parts)}${html.slice(at)}`;
}
