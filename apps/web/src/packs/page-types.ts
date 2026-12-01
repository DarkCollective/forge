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

/*
 * The page-side contracts of a pack's page entry (PACKS.md section 4.5), defined here because the page owns them. The
 * viewer is `io/viewers.ts`'s `Viewer`; a helper is the tier-1 check of an ext parameter (UI-TOOLKIT.md section 3.2).
 * A pack never imports the app, so a pack's own copies of these types agree with them structurally.
 */
import type { ExtCheckAnswer, ExtCheckRequest } from "@forge/worker";
import type { Viewer } from "../io/viewers.js";

/** The page API a pack must have been built for (`PACK_API` of `@forge/packs`). */
export const PAGE_PACK_API = 1;

/** Makes the viewer of a kind, on first use. */
export type ViewerFactory = () => Viewer;

/** One column of the data entering a step (`StepReport.out.schema`, RECIPES-1.2.md section 7.5). */
export interface HelperColumn {
  readonly name: string;
  readonly type: string;
}

/** One input of the step that holds the parameter (UI-TOOLKIT.md section 3.2). */
export interface HelperInput {
  readonly name: string;
  /** Absent when the schema is not known (no bake yet, or the step failed). */
  readonly schema?: readonly HelperColumn[];
  readonly truncated?: boolean;
}

export interface HelperContext {
  readonly op: string;
  readonly param: string;
  /** The schemas of the data entering the step. Absent when the page has none to give. */
  readonly inputs?: readonly HelperInput[];
  /**
   * Asks the bake Worker (`ext.check`, UI-TOOLKIT.md section 3.5). Absent when there is no worker to ask. It never rejects:
   * an answer that cannot be had is `unavailable`. It does not run while a bake does.
   */
  readonly extCheck?: (request: ExtCheckRequest, signal: AbortSignal) => Promise<ExtCheckAnswer>;
  /** The `fl.*` function names a completion may offer, when the page has them (R9a). */
  readonly flFunctions?: readonly string[];
}

/** A completion offered at the caret (UI-TOOLKIT.md section 3.2). */
export interface HelperCompletion {
  readonly label: string;
  readonly insert: string;
  readonly detail?: string;
  /** The UTF-16 offsets of the text the completion replaces. Absent: the identifier before the caret. */
  readonly from?: number;
  readonly to?: number;
}

export type CheckResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly message: string;
      /** 1-based, in code points. */
      readonly line?: number;
      readonly column?: number;
    };

/**
 * The helper of an ext parameter. `check` is tier 1: synchronous, dependency-free, run on every change. `checkAsync` is
 * tier 2 (the engine's own parser, reached through the Worker): the page calls it after tier 1 passed and the person
 * stopped typing, discards the answer of a request that was superseded, and aborts `signal` for it. A rejected promise
 * means the check could not run, and the page then shows nothing. A failure carries its position (`line`, `column`) in
 * the same form as tier 1.
 */
export interface ParamHelper {
  readonly kind: string;
  check(text: string, ctx: HelperContext): CheckResult;
  checkAsync?(text: string, ctx: HelperContext, signal: AbortSignal): Promise<CheckResult>;
  complete?(text: string, caret: number, ctx: HelperContext): readonly HelperCompletion[];
  tidy?(text: string, ctx: HelperContext): string;
}

export type ParamHelperFactory = () => ParamHelper;

/** One option of a text view: a choice or a switch, drawn by the dialog. */
export interface TextViewOption {
  readonly id: string;
  readonly label: string;
  readonly kind: "choice" | "bool";
  readonly choices?: readonly { readonly value: string; readonly label: string }[];
  readonly default: string | boolean;
  readonly hint?: string;
}

/** What the dialog gives a text view. */
export interface TextViewRequest {
  readonly recipe: unknown;
  readonly tabs: readonly { readonly name: string; readonly bytes: Uint8Array }[];
  /** The name of the tab that the recipe reads when it names none. */
  readonly activeTab?: string;
  readonly options: Readonly<Record<string, string | boolean>>;
  /**
   * Asks the bake Worker for a text (`ext.view`): the pack's kind and its JSON payload. The page holds no engine, so a text
   * form that needs one prints through this. Absent when the page has no worker to ask.
   */
  readonly extView?: (
    kind: string,
    payload: string,
    signal: AbortSignal,
  ) => Promise<TextViewAnswer>;
}

/** The answer of the Worker's viewer, as the dialog passes it on. */
export type TextViewAnswer =
  | { readonly status: "ok"; readonly text: string; readonly notes: readonly TextViewNote[] }
  | { readonly status: "failed"; readonly message: string; readonly notes: readonly TextViewNote[] }
  | { readonly status: "unavailable"; readonly reason: string };

/** What a text form leaves out, with the steps it is about. */
export interface TextViewNote {
  readonly message: string;
  readonly paths: readonly string[];
}

export type TextViewResult =
  | { readonly ok: true; readonly text: string; readonly notes: readonly TextViewNote[] }
  | { readonly ok: false; readonly message: string; readonly notes: readonly TextViewNote[] };

/** A text form of the recipe that a pack prints: one tab of the "View as text" dialog. */
export interface TextView {
  readonly id: string;
  readonly label: string;
  /** The button that opens it. */
  readonly title: string;
  readonly notesHeading: string;
  applies(recipe: unknown): boolean;
  readonly options: readonly TextViewOption[];
  render(request: TextViewRequest, signal: AbortSignal): Promise<TextViewResult>;
}

export type TextViewFactory = () => TextView;

/** What a pack's page entry default-exports. */
export interface PagePack {
  readonly packApi: number;
  readonly viewers: Readonly<Record<string, ViewerFactory>>;
  readonly helpers: Readonly<Record<string, ParamHelperFactory>>;
  /** The text forms of a recipe that the pack prints, by id (optional). */
  readonly textViews?: Readonly<Record<string, TextViewFactory>>;
}

function isFactoryMap(x: unknown): x is Readonly<Record<string, () => unknown>> {
  return (
    typeof x === "object" &&
    x !== null &&
    Object.values(x as Record<string, unknown>).every((f) => typeof f === "function")
  );
}

/** The default export of an imported page entry, or an error text. A module is code the build made, but it is checked. */
export function readPagePack(module: unknown): PagePack | string {
  const pack = (module as { default?: unknown } | null)?.default;
  if (typeof pack !== "object" || pack === null) return "the page entry has no default export";
  const p = pack as Record<string, unknown>;
  if (p.packApi !== PAGE_PACK_API) return `the page entry is for pack API ${String(p.packApi)}`;
  if (!isFactoryMap(p.viewers) || !isFactoryMap(p.helpers)) {
    return "the page entry's viewers and helpers must be maps of functions";
  }
  if (p.textViews !== undefined && !isFactoryMap(p.textViews)) {
    return "the page entry's textViews must be a map of functions";
  }
  return pack as PagePack;
}
