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
// Builds every reference page from the catalogue and the help document (UI.md section 8.2). Pure apart
// from the share encoding (async, no I/O): the Vite plugin (vite.reference.ts) reads the inputs and writes
// the result. Same input, same bytes: nothing here reads the clock, the environment or a random source.
import { mergeCatalogues } from "@forge/packs";
import { encodeShare } from "@forge/recipe";
import type { Catalogue, CatalogueOp, HelpDoc } from "@forge/ops";
import { planTryIt } from "../ops/try-it.js";
import { SITE_ORIGIN, describe, renderIndexPage, renderOpPage } from "./render.js";
import type { PackRef, PageParts, RenderData } from "./render.js";
import { escapeText, h } from "./html.js";
import type { SafeHtml } from "./html.js";
import { RELIX_HOST, relixReferenceUrl } from "./relix-links.js";
import { CORE } from "../ops/scope.js";
import type { SearchIndex, SiteGuide } from "./site-search.js";
import { guidePath } from "./content-fs.js";
import type { GuideFiles } from "./guides-fs.js";
import { recipeOps } from "./guides.js";
import { INDEX_PATH, assertUniquePaths, fileOfPath, opPath } from "./slug.js";

/** The markers a template (pages/ops/template/index.html) holds exactly once each. */
export const HEAD_MARKER = "<!--forge:head-->";
export const BODY_MARKER = "<!--forge:body-->";

export interface ReferencePage {
  /** URL path, with leading and trailing slash: /ops/ or /ops/<vocab>/<name>/. */
  readonly path: string;
  /** File inside the output directory: ops/index.html or ops/<vocab>/<name>/index.html. */
  readonly file: string;
  readonly html: string;
}

function once(template: string, marker: string): number {
  const first = template.indexOf(marker);
  if (first < 0 || template.indexOf(marker, first + 1) >= 0) {
    throw new Error(`reference pages: the template must contain ${marker} exactly once`);
  }
  return first;
}

/** Puts a page into the template. Plain slicing, so $ sequences in the page are never interpreted. */
export function fillTemplate(template: string, parts: PageParts): string {
  const head = once(template, HEAD_MARKER);
  const body = once(template, BODY_MARKER);
  if (head > body)
    throw new Error("reference pages: the head marker must come before the body marker");
  const meta = [
    `<title>${escapeText(parts.title)}</title>`,
    `<meta name="description" content="${escapeText(parts.description)}" />`,
    `<link rel="canonical" href="${escapeText(parts.canonical)}" />`,
  ].join("\n    ");
  return (
    template.slice(0, head) +
    meta +
    template.slice(head + HEAD_MARKER.length, body) +
    parts.body.toString() +
    template.slice(body + BODY_MARKER.length)
  );
}

/** The share fragments of every example of every op, built with the app's own encoder. */
export async function buildShares(
  catalogue: Catalogue,
  help: HelpDoc,
): Promise<Map<string, (string | null)[]>> {
  const shares = new Map<string, (string | null)[]>();
  for (const entry of help.ops) {
    const out: (string | null)[] = [];
    for (const ex of entry.examples) {
      const plan = planTryIt(entry.qname, ex);
      if (!plan.ok) {
        out.push(null);
        continue;
      }
      const result = await encodeShare(
        { recipe: plan.recipe, input: plan.bytes, inputEncoding: plan.encoding },
        { catalogue },
      );
      out.push(result.ok ? result.fragment : null);
    }
    shares.set(entry.qname, out);
  }
  return shares;
}

/** The parts of the Relix reference file (`packs/relix/gen/relix-reference.json`) that the pages read. */
export interface RelixReferenceFile {
  readonly source: { readonly name: string; readonly version: string };
  /** Per word (the name without `relix:`), the keys of its reference pages; a word with none is absent. */
  readonly words: Readonly<Record<string, readonly string[]>>;
  readonly pages: Readonly<
    Record<
      string,
      { readonly sections: readonly { readonly name: string; readonly text: string }[] }
    >
  >;
}

/** A pack whose operations get pages beside the core ones: its fragments as the pack build wrote them. */
export interface PackPages {
  /** The pack's id (its directory and `@forge/pack-<id>`). */
  readonly id: string;
  /** The pack's name from its manifest, as the app names it ("Cipher machines"). */
  readonly name: string;
  readonly catalogue: Catalogue;
  readonly help: HelpDoc;
  /** The Relix reference of the pack's words, when it has one (the `relix` pack). */
  readonly reference?: RelixReferenceFile;
}

/** What the pack list of a build says about a pack: its id and its channel (PACKS.md section 3). */
export interface PackFact {
  readonly id: string;
  readonly channel: string;
}

/**
 * The ids of the packs whose operations get pages, in id order: the stable packs. An internal pack (the `demo` pack) is
 * not in a production build, so it gets no pages there.
 */
export function pagePackIds(facts: readonly PackFact[]): string[] {
  return facts
    .filter((f) => f.channel === "stable")
    .map((f) => f.id)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Which pack each operation of the packs belongs to, by qname. */
export function packOfOps(packs: readonly PackPages[]): Map<string, PackRef> {
  const out = new Map<string, PackRef>();
  for (const p of packs) {
    for (const op of p.catalogue.ops) out.set(op.qname, { id: p.id, name: p.name });
  }
  return out;
}

/**
 * The core catalogue and help with the packs' operations added, as the app has them with the packs on: the version is the
 * core one (PACKS.md decision PK9), which is what a share link pins.
 */
export function withPacks(
  catalogue: Catalogue,
  help: HelpDoc,
  packs: readonly PackPages[],
): { readonly catalogue: Catalogue; readonly help: HelpDoc } {
  if (packs.length === 0) return { catalogue, help };
  for (const p of packs) {
    if (p.help.catalogue !== p.catalogue.version) {
      throw new Error(
        `reference pages: a pack's help.json was built for catalogue ${p.help.catalogue}, its catalogue.json is ${p.catalogue.version}; rebuild the pack`,
      );
    }
  }
  const merged = mergeCatalogues(
    catalogue,
    packs.map((p) => p.catalogue),
  );
  return {
    catalogue: { ...merged, version: catalogue.version },
    help: { ...help, ops: [...help.ops, ...packs.flatMap((p) => p.help.ops)] },
  };
}

/**
 * The "Relix reference" section of a word's page, or null for a word with no reference page (the hand-written sources and the
 * terminals). The links go to the Relix website, so each is named as an external site with its host.
 */
export function renderRelixSection(
  op: CatalogueOp,
  reference: RelixReferenceFile,
): SafeHtml | null {
  if (op.vocab !== "relix") return null;
  const links = (reference.words[op.name] ?? []).flatMap((key) => {
    const href = relixReferenceUrl(key);
    if (href === null) return [];
    const name = reference.pages[key]?.sections.find((s) => s.name === "Name")?.text.trim();
    return [{ href, label: name === undefined || name === "" ? key : name }];
  });
  if (links.length === 0) return null;
  return h`<h2 id="relix-reference">Relix reference</h2>
      <p class="value-meta">These links leave Forge and open the Relix website. The pages are from the reference of ${reference.source.name} ${reference.source.version}.</p>
      <ul class="links">
        ${links.map(
          (l) =>
            h`<li><a href="${l.href}" rel="noopener noreferrer">${l.label}</a> <span class="ext">(external site: ${RELIX_HOST})</span></li>`,
        )}
      </ul>`;
}

/** Puts a section at the end of the page's main content. Plain slicing, as `fillTemplate` does. */
export function addToMain(html: string, section: SafeHtml): string {
  const at = html.lastIndexOf("</main>");
  if (at < 0) throw new Error("reference pages: the page has no </main>");
  return `${html.slice(0, at)}  ${section.toString()}\n    ${html.slice(at)}`;
}

/** All pages: the index first, then one per operation in catalogue order (the packs' operations among them, by qname). */
export async function buildReferencePages(
  core: Catalogue,
  coreHelp: HelpDoc,
  template: string,
  packs: readonly PackPages[] = [],
): Promise<ReferencePage[]> {
  const { catalogue, help } = withPacks(core, coreHelp, packs);
  assertUniquePaths(catalogue);
  const data: RenderData = {
    catalogue,
    help: new Map(help.ops.map((o) => [o.qname, o])),
    shares: await buildShares(catalogue, help),
    packOf: packOfOps(packs),
  };
  const reference = packs.find((p) => p.reference !== undefined)?.reference;
  const pages: ReferencePage[] = [];
  const add = (path: string, parts: PageParts, section: SafeHtml | null = null): void => {
    const html = fillTemplate(template, parts);
    pages.push({
      path,
      file: fileOfPath(path),
      html: section === null ? html : addToMain(html, section),
    });
  };
  add(INDEX_PATH, renderIndexPage(data));
  for (const op of catalogue.ops) {
    const section = reference === undefined ? null : renderRelixSection(op, reference);
    add(opPath(op), renderOpPage(op, data), section);
  }
  return pages;
}

/**
 * The search index of the reference site: every operation of the core and of the packs given (the stable packs; an internal
 * pack is never given, and a pack's catalogue holds no operation of its internal vocabularies), with the line the index page
 * shows for it, the page it links to and its source ("core" or the pack's id), and the list of the packs with their names.
 * Operations are in qualified-name order and packs in id order, so the same input gives the same bytes.
 */
export function buildSearchIndex(
  core: Catalogue,
  coreHelp: HelpDoc,
  packs: readonly PackPages[] = [],
  guides: readonly GuideFiles[] = [],
): SearchIndex {
  const { catalogue, help } = withPacks(core, coreHelp, packs);
  assertUniquePaths(catalogue);
  const helpOf = new Map(help.ops.map((o) => [o.qname, o]));
  const packOf = packOfOps(packs);
  const ops = catalogue.ops
    .map((op) => ({
      qname: op.qname,
      name: op.name,
      aliases: [...op.aliases],
      category: op.category === null || op.category.trim() === "" ? null : op.category,
      doc: describe(op, helpOf.get(op.qname)),
      path: opPath(op),
      source: packOf.get(op.qname)?.id ?? CORE,
    }))
    .sort((a, b) => (a.qname < b.qname ? -1 : a.qname > b.qname ? 1 : 0));
  const list = packs
    .map((p) => ({ id: p.id, name: p.name }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { v: 2, packs: list, ops, guides: guides.map(searchGuide) };
}

/** The entry of a guide in the search index: its page, its pack, its title and summary and the question of each stage. */
export function searchGuide(g: GuideFiles): SiteGuide {
  return {
    path: guidePath(g.pack, g.slug),
    pack: g.pack,
    title: g.meta.title,
    summary: g.meta.summary,
    stages: g.stages.map((s) => ({ n: s.n, question: s.meta.question })),
  };
}

/** Where the build writes the file of the operations that guides use, relative to the site root, and where it is served. */
export const USED_IN_FILE = "packs/used-in.json";
export const USED_IN_PATH = "/packs/used-in.json";

/** One use of an operation: a stage of a guide (UI.md section 8.4 (b)). */
export interface UsedInEntry {
  readonly pack: string;
  readonly guide: string;
  readonly title: string;
  readonly stage: number;
  readonly question: string;
}

export interface UsedInFile {
  readonly v: 1;
  readonly ops: Readonly<Record<string, readonly UsedInEntry[]>>;
}

/**
 * The file `/packs/used-in.json`: for each operation that a stage of a guide uses (steps, lanes and the Forge words that a
 * Relix text calls), the stages that use it, in the order of the guides given (pack, then page order) and then the stage
 * number. It is made from the pipelines alone, with no engine run, and holds only operations that occur. Keys are in
 * qualified-name order, so the same guides give the same bytes.
 */
export function buildUsedIn(guides: readonly GuideFiles[]): UsedInFile {
  const found = new Map<string, UsedInEntry[]>();
  for (const g of guides) {
    for (const s of g.stages) {
      for (const qname of recipeOps(s.recipe)) {
        const entry: UsedInEntry = {
          pack: g.pack,
          guide: g.slug,
          title: g.meta.title,
          stage: s.n,
          question: s.meta.question,
        };
        const list = found.get(qname);
        if (list === undefined) found.set(qname, [entry]);
        else list.push(entry);
      }
    }
  }
  const ops: Record<string, readonly UsedInEntry[]> = {};
  for (const qname of [...found.keys()].sort()) ops[qname] = found.get(qname) as UsedInEntry[];
  return { v: 1, ops };
}

/** The sitemap with the reference pages added before the closing tag; the existing entries are kept. */
export function addToSitemap(sitemap: string, pages: readonly { readonly path: string }[]): string {
  const close = "</urlset>";
  const at = sitemap.lastIndexOf(close);
  if (at < 0) throw new Error("reference pages: sitemap.xml has no </urlset>");
  const entries = pages
    .map((p) => `  <url>\n    <loc>${escapeText(SITE_ORIGIN + p.path)}</loc>\n  </url>\n`)
    .join("");
  return sitemap.slice(0, at) + entries + sitemap.slice(at);
}
