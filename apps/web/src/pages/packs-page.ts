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
// The pages `/packs/` and `/packs/<id>/` (UI.md section 8.4): the index of the stable packs and one page for each, filled at
// build from a template like the reference pages (no engine run, nothing committed). Pure: the Vite plugin (vite.packs.ts)
// reads the manifests, the catalogues and the content of the packs and writes what this makes. Every string that comes from a
// manifest, a catalogue or a guide goes through `h` (escaped); no sentence about capabilities comes from a manifest.
import type { Catalogue, CatalogueOp, HelpDoc } from "@forge/ops";
import { NO_CAPABILITIES, capabilitySentences } from "../packs/capabilities.js";
import { fillTemplate } from "./build.js";
import type { ReferencePage } from "./build.js";
import { guidePath } from "./content-fs.js";
import type { ExampleFiles } from "./examples-fs.js";
import { examplePath, tagLabel } from "./examples-page.js";
import type { GuideFiles } from "./guides-fs.js";
import { empty, h, join } from "./html.js";
import type { SafeHtml } from "./html.js";
import { SITE_ORIGIN, describe, shell } from "./render.js";
import type { PageParts } from "./render.js";
import { fileOfPath, opPath } from "./slug.js";

export const PACKS_INDEX_PATH = "/packs/";

/** The path of the page of a pack. */
export const packPath = (id: string): string => `/packs/${id}/`;

/** What a manifest says about a pack that its page shows, normalised. */
export interface PackFacts {
  readonly id: string;
  readonly name: string;
  readonly summary: string;
  readonly description: string;
  readonly version: string;
  /** An https address, or null. */
  readonly homepage: string | null;
  /** `requires.packs`. */
  readonly requires: readonly string[];
  readonly capabilities: {
    readonly effects: readonly string[];
    readonly csp: Readonly<Record<string, readonly string[]>>;
  };
}

const text = (x: unknown): string => (typeof x === "string" ? x : "");

/** The facts of a manifest (as read from `manifest.json`): `csp` defaults to `{}`, `requires.packs` to none. */
export function packFacts(manifest: unknown): PackFacts {
  const m = (typeof manifest === "object" && manifest !== null ? manifest : {}) as Record<
    string,
    unknown
  >;
  const requires = (m["requires"] ?? {}) as { packs?: unknown };
  const caps = (m["capabilities"] ?? {}) as { effects?: unknown; csp?: unknown };
  const strings = (x: unknown): string[] =>
    Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : [];
  const csp: Record<string, string[]> = {};
  if (typeof caps.csp === "object" && caps.csp !== null) {
    for (const [k, v] of Object.entries(caps.csp)) csp[k] = strings(v);
  }
  const homepage = text(m["homepage"]);
  return {
    id: text(m["id"]),
    name: text(m["name"]),
    summary: text(m["summary"]),
    description: text(m["description"]),
    version: text(m["version"]),
    homepage: /^https:\/\/[^\s\\]+$/u.test(homepage) ? homepage : null,
    requires: strings(requires.packs),
    capabilities: { effects: strings(caps.effects), csp },
  };
}

/** A pack with everything its pages show. */
export interface PackContent {
  readonly facts: PackFacts;
  /** The pack's own operations, as its build wrote them (public vocabularies only). */
  readonly catalogue: Catalogue;
  readonly help: HelpDoc;
  readonly guides: readonly GuideFiles[];
  readonly examples: readonly ExampleFiles[];
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The host of an https address, for "external site: host". */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function guideCard(g: GuideFiles, names: ReadonlyMap<string, string>): SafeHtml {
  const others = g.meta.packs.filter((p) => p !== g.pack).map((p) => names.get(p) ?? p);
  return h`<li class="card"><h3><a href="${guidePath(g.pack, g.slug)}">${g.meta.title}</a></h3><p>${g.meta.summary}</p><p class="uses">${plural(g.stages.length, "stage", "stages")}${others.length === 0 ? empty : h`. Uses the ${join(others, ", ")} ${others.length === 1 ? "pack" : "packs"} as well.`}</p></li>`;
}

function exampleCard(ex: ExampleFiles): SafeHtml {
  return h`<li class="card"><h3><a href="${examplePath(ex)}">${ex.meta.title}</a></h3><p>${ex.meta.summary}</p><p class="tags"><span class="tag">${tagLabel(ex.meta.tags)}</span></p></li>`;
}

/** The sorted public vocabularies of a catalogue, each with its operations in name order. */
function byVocab(ops: readonly CatalogueOp[]): [string, CatalogueOp[]][] {
  const groups = new Map<string, CatalogueOp[]>();
  for (const op of ops) {
    const list = groups.get(op.vocab);
    if (list === undefined) groups.set(op.vocab, [op]);
    else list.push(op);
  }
  return [...groups]
    .sort(([a], [b]) => byText(a, b))
    .map(([v, list]) => [v, list.sort((a, b) => byText(a.name, b.name))]);
}

/** The index of the stable packs, in id order. */
export function renderPacksIndex(packs: readonly PackContent[]): PageParts {
  const sorted = packs.slice().sort((a, b) => byText(a.facts.id, b.facts.id));
  const cards = sorted.map((p) => {
    const f = p.facts;
    return h`<li class="card"><h2><a href="${packPath(f.id)}">${f.name}</a></h2><p>${f.summary}</p><p class="uses">${plural(p.catalogue.ops.length, "operation", "operations")}</p>${
      p.guides.length === 0
        ? empty
        : h`<ul class="plain">${p.guides.map((g) => h`<li><a href="${guidePath(g.pack, g.slug)}">${g.meta.title}</a></li>`)}</ul>`
    }</li>`;
  });
  const body = h`<h1>Packs</h1>
      <p class="lead">Packs are optional parts of Forge. Each has a page, with guides that teach a method and examples you can open.</p>
      <ul class="cards">${cards}</ul>`;
  return {
    title: "Packs | Forge",
    description:
      "The optional packs of Forge: what each one does, its operations, the guides that teach a method and the examples you can open.",
    canonical: `${SITE_ORIGIN}${PACKS_INDEX_PATH}`,
    body: shell(PACKS_INDEX_PATH, body, { mainClass: "examples" }),
  };
}

/** The page of one pack. `all` are the stable packs, for the names and the links of `requires`. */
export function renderPackPage(pack: PackContent, all: readonly PackContent[]): PageParts {
  const f = pack.facts;
  const names = new Map(all.map((p) => [p.facts.id, p.facts.name]));
  const sentences = capabilitySentences(f.capabilities);
  const vocabs = byVocab(pack.catalogue.ops);
  const helpOf = new Map(pack.help.ops.map((o) => [o.qname, o]));
  const body = h`<h1>${f.name}</h1>
      <p class="lead">${f.summary}</p>
      <section aria-labelledby="about">
        <h2 id="about">About this pack</h2>
        <p>${f.description}</p>
        <p class="value-meta">Version ${f.version}.${
          f.homepage === null
            ? empty
            : h` <a href="${f.homepage}" rel="noopener noreferrer">${hostOf(f.homepage)}</a> <span class="ext">(external site: ${hostOf(f.homepage)})</span>`
        }</p>
      </section>
      <section aria-labelledby="needs">
        <h2 id="needs">What it needs</h2>
        ${
          f.requires.length === 0
            ? h`<p>Nothing else.</p>`
            : h`<ul>${f.requires.map((id) => (names.has(id) ? h`<li><a href="${packPath(id)}">${names.get(id)}</a></li>` : h`<li>${id}</li>`))}</ul>`
        }
      </section>
      <section aria-labelledby="can-do">
        <h2 id="can-do">What it can do</h2>
        ${sentences.length === 0 ? h`<p>${NO_CAPABILITIES}</p>` : h`<ul>${sentences.map((s) => h`<li>This pack ${s}.</li>`)}</ul>`}
      </section>
      <section aria-labelledby="operations">
        <h2 id="operations">Operations</h2>
        <p class="value-meta">${plural(pack.catalogue.ops.length, "operation", "operations")} in ${plural(vocabs.length, "vocabulary", "vocabularies")}. The pack is off until you turn it on in Forge.</p>
        ${vocabs.map(
          ([vocab, ops]) => h`<h3 id="vocab-${vocab}"><code>${vocab}</code></h3>
        <ul class="op-list">
          ${ops.map((op) => h`<li><a href="${opPath(op)}"><code>${op.qname}</code></a><span class="op-list__text">${describe(op, helpOf.get(op.qname))}</span></li>`)}
        </ul>`,
        )}
      </section>
      <section aria-labelledby="guides">
        <h2 id="guides">Guides</h2>
        ${pack.guides.length === 0 ? h`<p>This pack has no guides yet.</p>` : h`<ul class="cards">${pack.guides.map((g) => guideCard(g, names))}</ul>`}
      </section>
      <section aria-labelledby="examples">
        <h2 id="examples">Examples</h2>
        ${pack.examples.length === 0 ? h`<p>This pack has no examples yet.</p>` : h`<ul class="cards">${pack.examples.map(exampleCard)}</ul>`}
      </section>`;
  return {
    title: `${f.name} pack | Forge`,
    description: f.summary,
    canonical: `${SITE_ORIGIN}${packPath(f.id)}`,
    body: shell(PACKS_INDEX_PATH, body, { below: true, mainClass: "examples" }),
  };
}

/** The index and a page for each pack, in id order, filled into the template. */
export function buildPackPages(template: string, packs: readonly PackContent[]): ReferencePage[] {
  const sorted = packs.slice().sort((a, b) => byText(a.facts.id, b.facts.id));
  const add = (path: string, parts: PageParts): ReferencePage => ({
    path,
    file: fileOfPath(path),
    html: fillTemplate(template, parts),
  });
  return [
    add(PACKS_INDEX_PATH, renderPacksIndex(sorted)),
    ...sorted.map((p) => add(packPath(p.facts.id), renderPackPage(p, sorted))),
  ];
}

/** The paths that the sitemap adds for the packs: the pages above, every guide and every pack example. */
export function packSitemapPaths(packs: readonly PackContent[]): string[] {
  const sorted = packs.slice().sort((a, b) => byText(a.facts.id, b.facts.id));
  return [
    PACKS_INDEX_PATH,
    ...sorted.flatMap((p) => [
      packPath(p.facts.id),
      ...p.guides.map((g) => guidePath(g.pack, g.slug)),
      ...p.examples.map((e) => examplePath(e)),
    ]),
  ];
}
