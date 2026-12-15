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
// The pages of the guides (UI.md section 8.4), made from the files of a guide directory and one template
// (pages/packs/_template/guide.html). Pure: strings in, strings out, the same input giving the same bytes. The share links are
// made by the caller (guides.ts and examples.ts hold the encoder side) because they need the encoder and the catalogues.
//
// Everything that is data (titles, questions, captions, `when` lines, inputs, results, operation names) goes through
// `escapeText`. The only unescaped markup is the prose of a guide (prose.html), which the pack's authors write, and the template.
import { escapeText } from "./html.js";
import {
  clearNotice,
  fillTemplate,
  opsMarkup,
  packsPhrase,
  resultMarkup,
  sampleMarkup,
  usedOps,
} from "./examples-page.js";
import { flatSteps } from "./examples-fs.js";
import type { PageEnv } from "./examples-page.js";
import { guidePath } from "./content-fs.js";
import type { GuideFiles, StageFiles } from "./guides-fs.js";

/** What a guide page needs besides the guide: the share link of each stage and the names of the packs and guides. */
export interface GuideContext {
  /** The share fragment of each stage, without `#`, in stage order. */
  readonly fragments: readonly string[];
  /** The name of each pack, by id. */
  readonly packNames: Readonly<Record<string, string>>;
  /** The title of each guide of the pack, by slug. */
  readonly guideTitles: Readonly<Record<string, string>>;
  /** The facts about the catalogue of each stage's packs, in stage order. */
  readonly envs: readonly PageEnv[];
}

const plain = (v: unknown): string => {
  const text = typeof v === "string" ? v : JSON.stringify(v);
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
};

const code = (text: string): string => `<code>${escapeText(text)}</code>`;

/** The parameters of an op, as " with a = 1, b = 2". */
function paramsText(params: unknown): string {
  const set =
    params !== null && typeof params === "object"
      ? Object.entries(params as Record<string, unknown>)
          .map(([k, v]) => `${code(k)} = ${code(plain(v))}`)
          .join(", ")
      : "";
  return set === "" ? "" : ` with ${set}`;
}

/**
 * The steps of a pipeline as the cards of the app list them (`flatSteps`): one item for each step, lanes included, in order.
 * The test of an `if` is not a step of its own: it is told in the item of the `if`, as the app draws it in the card.
 */
export function stepsMarkup(recipe: unknown): string {
  const items = flatSteps(recipe).map((step) => {
    if (step["kind"] === "if") {
      const test = step["test"] as Record<string, unknown> | null;
      const how =
        test?.["kind"] === "op"
          ? ` when ${code(String(test["op"]))}${paramsText(test["params"])}`
          : test?.["kind"] === "regex"
            ? ` when the data matches ${code(String(test["pattern"]))}`
            : "";
      return `<li>${code("if")}${how}</li>`;
    }
    const name = typeof step["op"] === "string" ? step["op"] : String(step["kind"]);
    return `<li>${code(name)}${paramsText(step["params"])}</li>`;
  });
  return `<ol class="steps">${items.join("")}</ol>`;
}

function stageSamples(s: StageFiles): string[] {
  const out: string[] = [];
  if (s.meta.input !== undefined && s.input !== null) {
    out.push(sampleMarkup("Input 1", s.input, s.meta.input));
  }
  for (const [i, tab] of s.meta.tabs.entries()) {
    out.push(sampleMarkup(`Tab ${tab.name}`, s.tabs[i]?.bytes ?? new Uint8Array(), tab));
  }
  return out;
}

/** The links that end a stage: where `next` goes, the continuation, or the end of the guide. */
function decideLinks(g: GuideFiles, s: StageFiles, ctx: GuideContext): string {
  const count = g.stages.length;
  const label = (n: number): string =>
    `stage ${n}: ${escapeText(g.stages[n - 1]?.meta.question ?? "")}`;
  if (s.meta.next === undefined) {
    return s.n < count
      ? `<p class="continue">Continue to <a href="#stage-${s.n + 1}">${label(s.n + 1)}</a>.</p>`
      : `<p class="continue">That is the end of the guide.</p>`;
  }
  if (s.meta.next.length === 0) return `<p class="continue">That is the end of the guide.</p>`;
  const items = s.meta.next.map((link) => {
    const stage = /^stage-(\d+)$/.exec(link.to)?.[1];
    if (stage !== undefined) {
      return `<li><a href="#stage-${stage}">${escapeText(link.when)}</a> (${label(Number(stage))})</li>`;
    }
    const slug = link.to.replace(/^guide:/, "");
    const title = ctx.guideTitles[slug] ?? slug;
    return `<li><a href="${guidePath(g.pack, slug)}">${escapeText(link.when)}</a> (the guide ${escapeText(title)})</li>`;
  });
  return `<ul class="decide">${items.join("")}</ul>`;
}

function stageMarkup(g: GuideFiles, s: StageFiles, ctx: GuideContext): string {
  const env = ctx.envs[s.n - 1] as PageEnv;
  if (s.result === null) {
    throw new Error(`guides/${g.slug}: stage-${s.n}/result.json is missing (run the refresh)`);
  }
  const ops = usedOps(s.recipe, env, `${g.slug}/stage-${s.n}`);
  return [
    `<section id="stage-${s.n}" aria-labelledby="stage-${s.n}-h">`,
    `<h2 id="stage-${s.n}-h">Stage ${s.n}: ${escapeText(s.meta.question)}</h2>`,
    g.prose[`stage-${s.n}:question`] ?? "",
    `<h3>Look</h3>`,
    stepsMarkup(s.recipe),
    `<p>The operations of this stage, each linked to its reference page in Forge:</p>`,
    opsMarkup(ops, env),
    `<p class="action"><a class="button" href="/#${escapeText(ctx.fragments[s.n - 1] ?? "")}">Open in Forge</a></p>`,
    clearNotice(s.meta.input !== undefined, s.meta.tabs.length),
    `<h3>The input</h3>`,
    ...stageSamples(s),
    `<h3>Read</h3>`,
    resultMarkup(s.result, s.meta.result.view, s.meta.result.caption),
    g.prose[`stage-${s.n}:read`] ?? "",
    `<h3>Decide</h3>`,
    g.prose[`stage-${s.n}:decide`] ?? "",
    decideLinks(g, s, ctx),
    `</section>`,
  ]
    .filter((x) => x !== "")
    .join("\n");
}

/** The `<main>` of the page of a guide. */
export function guideMain(g: GuideFiles, ctx: GuideContext): string {
  const packName = ctx.packNames[g.pack] ?? g.pack;
  const used = g.meta.packs.map((id) => ctx.packNames[id] ?? id);
  const outline = g.stages
    .map((s) => `<li><a href="#stage-${s.n}">${escapeText(s.meta.question)}</a></li>`)
    .join("");
  const out = [
    `<p class="crumbs"><a href="/packs/">All packs</a> / <a href="/packs/${escapeText(g.pack)}/">${escapeText(packName)}</a></p>`,
    `<h1>${escapeText(g.meta.title)}</h1>`,
    `<p class="lead">${escapeText(g.meta.summary)}</p>`,
    `<p class="tags"><span class="tag">${escapeText(packName)} pack</span></p>`,
    `<p>Uses ${escapeText(packsPhrase(used))}, which Forge asks to turn on when you open a link. Everything runs in your browser.</p>`,
    g.prose["intro"] ?? "",
    `<h2 id="outline">The stages</h2>`,
    `<ol class="outline">${outline}</ol>`,
    ...g.stages.map((s) => stageMarkup(g, s, ctx)),
  ];
  return `<main id="main" class="page examples guide">\n${out.filter((x) => x !== "").join("\n")}\n</main>`;
}

/** The whole page of a guide, before formatting. */
export function guidePage(template: string, g: GuideFiles, ctx: GuideContext): string {
  return fillTemplate(template, {
    title: `${g.meta.title} | Forge guides`,
    description: g.meta.description ?? g.meta.summary,
    path: guidePath(g.pack, g.slug),
    main: guideMain(g, ctx),
  });
}
