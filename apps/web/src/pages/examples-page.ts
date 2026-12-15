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
// The pages of /examples/ (UI.md section 8.3), made from the files of the example directories and one template
// (pages/examples/template.html). Pure: strings in, strings out, the same input giving the same bytes. The share link
// is made by the caller (examples.ts) because it needs the encoder and the catalogue.
//
// Everything that is data (titles, tab contents, results, op names) goes through `escapeText`. The only unescaped
// markup is the prose of an example (prose.html), which the repository's authors write, and the template.
import { showCell } from "../io/table-model.js";
import { escapeText } from "./html.js";
import { SITE_ORIGIN, flCalls, opNames } from "./examples-fs.js";
import type { ExampleFiles, InputMeta, ProseSection, ResultFile } from "./examples-fs.js";
import { relixReferenceUrl } from "./relix-links.js";
import { slugSegment } from "./slug.js";

/** What the pages need to know about the catalogue and the Relix reference. */
export interface PageEnv {
  /** Every operation of the catalogue with the example's packs on, as `vocab:name`. */
  readonly knownOps: ReadonlySet<string>;
  /** `words` of packs/relix/gen/relix-reference.json: the doc keys of each Relix word. */
  readonly relixWords: Readonly<Record<string, readonly string[]>>;
}

/** An operation that an example uses. */
export interface UsedOp {
  readonly qname: string;
  readonly vocab: string;
  readonly name: string;
  /** The ways it is called: "step" (a step of the recipe) and/or "fl" (`fl.vocab.name` inside a Relix expression). */
  readonly via: readonly ("step" | "fl")[];
}

/**
 * The operations of a recipe: its steps (`op`, lanes included) and the Forge words that Relix text calls as
 * `fl.<vocab>.<name>`, in order of first use, each once. Fails when a name is not an operation of the catalogue.
 */
export function usedOps(recipe: unknown, env: PageEnv, slug = "?"): UsedOp[] {
  const found = new Map<string, Set<"step" | "fl">>();
  const add = (qname: string, via: "step" | "fl"): void => {
    if (!env.knownOps.has(qname)) {
      throw new Error(
        `examples/${slug}: the pipeline uses ${qname}, which is not in the catalogue`,
      );
    }
    found.set(qname, (found.get(qname) ?? new Set()).add(via));
  };
  for (const qname of opNames(recipe)) add(qname, "step");
  for (const qname of flCalls(recipe)) add(qname, "fl");
  return [...found].map(([qname, via]) => {
    const at = qname.indexOf(":");
    return {
      qname,
      vocab: qname.slice(0, at),
      name: qname.slice(at + 1),
      via: (["step", "fl"] as const).filter((v) => via.has(v)),
    };
  });
}

/** Whether the recipe has steps of the Relix vocabulary. */
export function usesRelix(recipe: unknown): boolean {
  return opNames(recipe).some((q) => q.startsWith("relix:"));
}

/** The path of the page of an example: `/examples/<slug>/`, or `/packs/<id>/examples/<slug>/` for the example of a pack. */
export function examplePath(ex: Pick<ExampleFiles, "pack" | "slug">): string {
  return ex.pack === null ? `/examples/${ex.slug}/` : `/packs/${ex.pack}/examples/${ex.slug}/`;
}

/** "the Relix pack", "the A and B packs", "the A, B and C packs". */
export function packsPhrase(names: readonly string[]): string {
  if (names.length === 1) return `the ${names[0]} pack`;
  return `the ${names.slice(0, -1).join(", ")} and ${names.at(-1)} packs`;
}

/** The label of the tag: "Forge", or "Forge + Relix". */
export function tagLabel(tags: readonly string[]): string {
  return tags.join(" + ");
}

// ---------------------------------------------------------------------------------------------
// Samples: tabs, input and result
// ---------------------------------------------------------------------------------------------

const decoder = new TextDecoder("utf-8", { fatal: true });

function cell(value: unknown): string {
  if (value === null || value === undefined) return "";
  return escapeText(typeof value === "object" ? JSON.stringify(value) : String(value));
}

/**
 * A cell of a result table as the app's table viewer draws it (`showCell` of `io/table-model.ts`): `null` for a null, two quote
 * marks for the empty text, and control, invisible and bidirectional characters as escapes.
 */
export function resultCell(value: unknown): string {
  return typeof value === "string" || value === null
    ? escapeText(showCell(value).text)
    : cell(value);
}

interface Table {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly unknown[])[];
}

/** The rows of CSV text (RFC 4180: quotes, doubled quotes, line breaks inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    if (quoted) {
      if (c === '"' && text.charAt(i + 1) === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text.charAt(i + 1) === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function tableOf(text: string, format: "ndjson" | "csv"): Table {
  if (format === "csv") {
    const rows = parseCsv(text);
    return { columns: rows[0] ?? [], rows: rows.slice(1) };
  }
  const objects = text
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as Record<string, unknown>);
  const columns: string[] = [];
  for (const o of objects)
    for (const k of Object.keys(o)) if (!columns.includes(k)) columns.push(k);
  return { columns, rows: objects.map((o) => columns.map((k) => o[k])) };
}

function tableMarkup(
  columns: readonly string[],
  rows: readonly (readonly unknown[])[],
  caption: string,
  cellText: (value: unknown) => string = cell,
): string {
  const head = columns.map((c) => `<th scope="col">${cell(c)}</th>`).join("");
  const body = rows
    .map((r) => `<tr>${r.map((v) => `<td>${cellText(v)}</td>`).join("")}</tr>`)
    .join("");
  return `<div class="sample"><table><caption>${escapeText(caption)}</caption><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function preMarkup(text: string, caption: string): string {
  return `<figure class="sample"><figcaption>${escapeText(caption)}</figcaption><pre class="code">${escapeText(text)}</pre></figure>`;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** A hex dump of the first bytes: offset, sixteen bytes in two groups of eight, and the printable characters. */
export function hexDump(bytes: Uint8Array): string {
  const lines: string[] = [];
  for (let at = 0; at < bytes.length; at += 16) {
    const chunk = bytes.subarray(at, at + 16);
    const hex = [...chunk].map((b) => b.toString(16).padStart(2, "0"));
    const left = hex.slice(0, 8).join(" ").padEnd(23);
    const right = hex.slice(8).join(" ").padEnd(23);
    const ascii = [...chunk]
      .map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : "."))
      .join("");
    lines.push(`${at.toString(16).padStart(8, "0")}  ${left}  ${right}  |${ascii}|`);
  }
  return lines.join("\n");
}

/** Bytes from the hex digits that result.json holds. */
export function bytesOfHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}

/** The markup of the samples of one tab, or of the main input: a table, an excerpt of text or a hex dump. */
export function sampleMarkup(label: string, bytes: Uint8Array, meta: InputMeta): string {
  if (meta.format === "hex") {
    const limit = meta.limit ?? 64;
    const shown = bytes.subarray(0, limit);
    const caption =
      meta.caption ??
      (bytes.length <= limit
        ? `${label}: all ${plural(bytes.length, "byte", "bytes")}`
        : `${label}: the first ${limit} of ${bytes.length} bytes`);
    return preMarkup(hexDump(shown), caption);
  }
  const text = decoder.decode(bytes);
  if (meta.format === "text") {
    const limit = meta.limit ?? 8;
    const lines = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
    const caption =
      meta.caption ??
      (lines.length <= limit
        ? `${label}: all ${plural(lines.length, "line", "lines")}`
        : `${label}: the first ${limit} of ${lines.length} lines`);
    return preMarkup(lines.slice(0, limit).join("\n"), caption);
  }
  const table = tableOf(text, meta.format);
  const limit = meta.limit ?? 6;
  const total = table.rows.length;
  const caption =
    meta.caption ??
    (total <= limit
      ? `${label}: all ${plural(total, "row", "rows")}`
      : `${label}: the first ${limit} of ${total} rows`);
  return tableMarkup(table.columns, table.rows.slice(0, limit), caption);
}

/** The markup of the result. A table result must be shown as a table, and a bytes result as text or hex. */
export function resultMarkup(
  result: ResultFile,
  view: "table" | "text" | "hex",
  caption: string,
): string {
  if (view === "table") {
    if (result.kind !== "table")
      throw new Error("the result is not a table, so result.view cannot be table");
    return tableMarkup(
      result.columns.map((c) => c.name),
      result.rows,
      caption,
      resultCell,
    );
  }
  if (result.kind === "value") {
    if (view !== "text") {
      throw new Error(`the result is a record or a list, so result.view cannot be ${view}`);
    }
    return preMarkup(result.text, caption);
  }
  if (result.kind !== "bytes")
    throw new Error(`the result is a table, so result.view cannot be ${view}`);
  if (view === "text") {
    if (result.text === null)
      throw new Error("the result is not UTF-8 text, so result.view cannot be text");
    return preMarkup(result.text.replace(/\n$/, ""), caption);
  }
  return preMarkup(hexDump(bytesOfHex(result.hex)), caption);
}

// ---------------------------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------------------------

function externalLink(href: string, label: string): string {
  const host = new URL(href).host;
  return `<a href="${escapeText(href)}" rel="noopener noreferrer">${escapeText(label)}</a> <span class="ext">(external site: ${escapeText(host)})</span>`;
}

/** The list of the operations of an example, each linked to its reference page, Relix words also to the Relix site. */
export function opsMarkup(ops: readonly UsedOp[], env: PageEnv): string {
  const items = ops.map((op) => {
    const here = `/ops/${slugSegment(op.vocab)}/${slugSegment(op.name)}/`;
    const how = op.via.includes("fl")
      ? ` <span class="how">(called from Relix as <code>fl.${escapeText(op.vocab.replaceAll("-", "_"))}.${escapeText(op.name.replaceAll("-", "_"))}</code>${op.via.includes("step") ? ", and as a step" : ""})</span>`
      : "";
    const docs = op.vocab === "relix" ? (env.relixWords[op.name] ?? []) : [];
    const outside = docs.map((key) => {
      const base = key.replace(/^.*\//, "").replace(/\.md$/, "");
      const url = relixReferenceUrl(key);
      return url === null
        ? ""
        : ` ${externalLink(url, `Relix reference: ${docs.length > 1 ? base : op.name}`)}`;
    });
    return `<li><a href="${here}"><code>${escapeText(op.qname)}</code></a>${how}${outside.join("")}</li>`;
  });
  return `<ul class="ops-used">${items.join("")}</ul>`;
}

function prose(ex: ExampleFiles, section: ProseSection, required: boolean): string {
  const text = ex.prose[section];
  if (text === undefined) {
    if (required)
      throw new Error(`examples/${ex.slug}: prose.html has no <!--prose:${section}--> section`);
    return "";
  }
  return text;
}

/**
 * The note that the link carries the sample data in the clear. The subject, the verb and the next sentence agree with how
 * many inputs there are: the main input alone, one tab alone, or several (a tab with the main input is two).
 */
export function clearNotice(hasMain: boolean, tabs: number): string {
  const count = (hasMain ? 1 : 0) + tabs;
  const what = count > 1 ? "the inputs" : tabs === 1 ? "the input tab" : "the input";
  const [be, they] = count > 1 ? ["are", "They are"] : ["is", "It is"];
  return `<p class="notice">The link carries the sample data in the clear: ${what} below ${be} written into the address, compressed but not encrypted. ${they} made up. Read the <a href="/privacy/">privacy page</a> before you send a link that holds real data.</p>`;
}

/** The `<main>` of the page of one example. `fragment` is the share fragment without `#`. */
export function exampleMain(ex: ExampleFiles, fragment: string, env: PageEnv): string {
  const relix = usesRelix(ex.recipe);
  const tagged = ex.meta.tags.includes("Relix");
  if (relix !== tagged) {
    throw new Error(
      `examples/${ex.slug}: the pipeline ${relix ? "has" : "has no"} Relix steps but the tags ${tagged ? "include" : "do not include"} Relix`,
    );
  }
  const ops = usedOps(ex.recipe, env, ex.slug);
  const samples: string[] = [];
  if (ex.meta.input !== undefined && ex.input !== null) {
    samples.push(sampleMarkup("Input 1", ex.input, ex.meta.input));
  }
  for (const [i, tab] of ex.meta.tabs.entries()) {
    samples.push(sampleMarkup(`Tab ${tab.name}`, ex.tabs[i]?.bytes ?? new Uint8Array(), tab));
  }
  const out: string[] = [
    `<p class="crumbs"><a href="/examples/">All examples</a></p>`,
    `<h1>${escapeText(ex.meta.title)}</h1>`,
    `<p class="lead">${escapeText(ex.meta.summary)}</p>`,
    `<p class="tags"><span class="tag">${escapeText(tagLabel(ex.meta.tags))}</span></p>`,
    prose(ex, "intro", true),
    ex.meta.tags.length > 1
      ? `<p>The pipeline uses ${escapeText(packsPhrase(ex.meta.tags.slice(1)))}, which Forge asks to turn on when you open it. Everything runs in your browser.</p>`
      : `<p>The pipeline uses only Forge's own operations, so no pack is needed. Everything runs in your browser.</p>`,
    `<p class="action"><a class="button" href="/#${escapeText(fragment)}">Open in Forge</a></p>`,
    clearNotice(ex.meta.input !== undefined, ex.meta.tabs.length),
    `<h2 id="inputs">${ex.meta.tabs.length > 0 ? "The input tabs" : "The input"}</h2>`,
    prose(ex, "inputs", false),
    ...samples,
    `<h2 id="steps">The steps</h2>`,
    prose(ex, "steps", true),
    `<h2 id="ops">Operations used</h2>`,
    `<p>Each operation links to its reference page in Forge.${relix ? " A Relix word also links to its page on the Relix website, which is another site." : ""}</p>`,
    opsMarkup(ops, env),
    `<h2 id="result">The result</h2>`,
    prose(ex, "result", true),
  ];
  if (ex.result === null)
    throw new Error(`examples/${ex.slug}: result.json is missing (run the refresh)`);
  out.push(resultMarkup(ex.result, ex.meta.result.view, ex.meta.result.caption));
  if (relix) {
    if (ex.relixText === null)
      throw new Error(`examples/${ex.slug}: relix.txt is missing (run the refresh)`);
    out.push(
      `<h2 id="relix">The same pipeline as Relix text</h2>`,
      prose(ex, "relix", true),
      preMarkup(ex.relixText, "The Relix text of the pipeline"),
    );
  }
  return `<main id="main" class="page examples">\n${out.filter((s) => s !== "").join("\n")}\n</main>`;
}

/** The `<main>` of the index: one card per example, in order. */
export function indexMain(examples: readonly ExampleFiles[], env: PageEnv): string {
  const cards = examples.map((ex) => {
    const uses = usedOps(ex.recipe, env, ex.slug)
      .map((o) => `<code>${escapeText(o.qname)}</code>`)
      .join(", ");
    return `<li class="card"><h2><a href="${examplePath(ex)}">${escapeText(ex.meta.title)}</a></h2><p>${escapeText(ex.meta.summary)}</p><p class="tags"><span class="tag">${escapeText(tagLabel(ex.meta.tags))}</span> <span class="uses">Uses: ${uses}</span></p></li>`;
  });
  return [
    `<main id="main" class="page examples">`,
    `<h1>Examples</h1>`,
    `<p class="lead">Worked examples of Forge, alone and with its packs. Each one has its own page with the data, the steps and the result, and opens in the app with its pipeline and its data loaded, so you can read it, change it and run it.</p>`,
    `<ul class="cards">${cards.join("")}</ul>`,
    `</main>`,
  ].join("\n");
}

export const HEAD_MARKER = "<!--forge:head-->";
export const MAIN_MARKER = "<!--forge:main-->";
export const CURRENT_MARKER = 'aria-current="forge:current"';

/** The page parts that the template needs. */
export interface PageParts {
  readonly title: string;
  readonly description: string;
  /** The path of the page: /examples/ or /examples/<slug>/. */
  readonly path: string;
  readonly main: string;
}

/** Puts a page into the template. Plain slicing, so `$` in the page is never interpreted. */
export function fillTemplate(template: string, parts: PageParts): string {
  for (const marker of [HEAD_MARKER, MAIN_MARKER, CURRENT_MARKER]) {
    const first = template.indexOf(marker);
    if (first < 0 || template.indexOf(marker, first + 1) >= 0) {
      throw new Error(`examples: the template must contain ${marker} exactly once`);
    }
  }
  const head = [
    `<title>${escapeText(parts.title)}</title>`,
    `<meta name="description" content="${escapeText(parts.description)}" />`,
    `<link rel="canonical" href="${escapeText(SITE_ORIGIN + parts.path)}" />`,
  ].join("\n    ");
  const current = `aria-current="${parts.path === "/examples/" || parts.path === "/packs/" ? "page" : "true"}"`;
  return template
    .split(HEAD_MARKER)
    .join(head)
    .split(MAIN_MARKER)
    .join(parts.main)
    .split(CURRENT_MARKER)
    .join(current);
}

/** The whole page of an example, before formatting. */
export function examplePage(
  template: string,
  ex: ExampleFiles,
  fragment: string,
  env: PageEnv,
): string {
  return fillTemplate(template, {
    title: `${ex.meta.title} | Forge examples`,
    description: ex.meta.description ?? ex.meta.summary,
    path: examplePath(ex),
    main: exampleMain(ex, fragment, env),
  });
}

/** The whole page of the index, before formatting. */
export function indexPage(
  template: string,
  examples: readonly ExampleFiles[],
  env: PageEnv,
): string {
  return fillTemplate(template, {
    title: "Examples | Forge",
    description:
      "Worked examples of Forge, alone and with its Relix pack, each with its data, steps and result and a link that opens the whole pipeline in Forge.",
    path: "/examples/",
    main: indexMain(examples, env),
  });
}

/**
 * The sitemap with an entry for the index and for every example, in place of the entries of /examples/ it has. The
 * other entries are kept as they are, and so is the date of an entry that exists; a new one gets the date of the index.
 */
export function sitemapWith(sitemap: string, slugs: readonly string[]): string {
  const entryRe = new RegExp(
    `  <url>\\n    <loc>${SITE_ORIGIN}(/examples/[^<]*)</loc>\\n(?:    <lastmod>([^<]*)</lastmod>\\n)?  </url>\\n`,
    "g",
  );
  const dates = new Map<string, string>();
  let at = -1;
  for (const m of sitemap.matchAll(entryRe)) {
    if (at < 0) at = m.index ?? 0;
    if (m[2] !== undefined) dates.set(m[1] as string, m[2]);
  }
  if (!dates.has("/examples/"))
    throw new Error("examples: sitemap.xml has no dated entry for /examples/");
  const fallback = dates.get("/examples/") as string;
  const entry = (path: string): string =>
    `  <url>\n    <loc>${SITE_ORIGIN}${path}</loc>\n    <lastmod>${dates.get(path) ?? fallback}</lastmod>\n  </url>\n`;
  const block = ["/examples/", ...slugs.map((s) => `/examples/${s}/`)].map(entry).join("");
  const rest = sitemap.replace(entryRe, "");
  return rest.slice(0, at) + block + rest.slice(at);
}
