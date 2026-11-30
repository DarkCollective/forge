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
 * The page-side contracts a pack's page entry meets (PACKS.md section 4.5), written out here as types. A pack never
 * imports the app (`apps/web`), so these are the shapes of the viewer contract (UI-TOOLKIT.md section 1.2) and of the
 * parameter helper (UI-TOOLKIT.md section 3.2) as the relix pack needs them. They are structural: the app's `Viewer` and
 * helper types accept them as they are. PACKS.md names `ViewerFactory` and `ParamHelperFactory` without defining them; the
 * demo reads them as functions that make the viewer or helper on first use.
 */

/** An `ext` output as the page receives it (`OutputValue` of `@forge/worker`, the `ext` variant). */
export interface ExtOutput {
  readonly kind: "ext";
  readonly extKind: string;
  /** The kind's text form, cut at the display limit. */
  readonly text: string;
  readonly truncated: boolean;
  /** The kind's structured-clone-safe summary (`ExtKind.view`). */
  readonly view?: unknown;
}

export interface ViewerContext {
  readonly place: "output" | "partial" | "paused" | "register";
  readonly compact: boolean;
  /** Aborted when the node is removed. */
  readonly signal: AbortSignal;
}

/** An op that makes a kind out of data the kind does not take, offered in the hint of a red row. */
export interface KindRepair {
  readonly from: string;
  readonly op: string;
  readonly label: string;
}

export interface Viewer {
  readonly kind: string;
  readonly noun: string;
  /** May throw: the host shows the text form. Builds its nodes by script only. */
  render(output: ExtOutput, ctx: ViewerContext): HTMLElement;
  summary?(output: ExtOutput): string | null;
  copyText?(output: ExtOutput): string;
  readonly repairs?: readonly KindRepair[];
}

export type ViewerFactory = () => Viewer;

/** One column of the data entering a step. */
export interface HelperColumn {
  readonly name: string;
  readonly type: string;
}

/** One input of the step that holds the parameter. */
export interface HelperInput {
  readonly name: string;
  readonly schema?: readonly HelperColumn[];
  readonly truncated?: boolean;
}

/** An answer of the bake Worker's `ext.check` (`ExtCheckAnswer` of `@forge/ops`). */
export type ExtCheckAnswer =
  | { readonly status: "ok" }
  | {
      readonly status: "invalid";
      readonly message: string;
      readonly line?: number;
      readonly column?: number;
    }
  | { readonly status: "unavailable"; readonly reason: string };

/** The request of `ext.check` (`ExtCheckRequest` of `@forge/ops`). */
export interface ExtCheckRequest {
  readonly kind: string;
  readonly text: string;
  readonly op: string;
  readonly param: string;
  readonly inputs?: readonly { readonly name: string; readonly schema?: readonly HelperColumn[] }[];
}

export interface CheckContext {
  readonly op: string;
  readonly param: string;
  /** The schemas of the data entering the step, from the last bake. */
  readonly inputs?: readonly HelperInput[];
  /** Asks the bake Worker (`ext.check`). Absent when the page has no worker to ask. */
  readonly extCheck?: (request: ExtCheckRequest, signal: AbortSignal) => Promise<ExtCheckAnswer>;
  /** The `fl.*` function names, when the page has them (R9a). */
  readonly flFunctions?: readonly string[];
}

/** A completion offered at the caret; `from` and `to` are the UTF-16 offsets of the text it replaces. */
export interface HelperCompletion {
  readonly label: string;
  readonly insert: string;
  readonly detail?: string;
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

/** The tier-1 helper of an ext parameter. */
export interface ParamHelper {
  readonly kind: string;
  check(text: string, ctx: CheckContext): CheckResult;
  /** Tier 2, through the bake Worker. A rejected promise means the check could not run. */
  checkAsync?(text: string, ctx: CheckContext, signal: AbortSignal): Promise<CheckResult>;
  complete?(text: string, caret: number, ctx: CheckContext): readonly HelperCompletion[];
  tidy?(text: string, ctx: CheckContext): string;
}

export type ParamHelperFactory = () => ParamHelper;

/** What a pack's page entry default-exports (PACKS.md section 4.5). */
export interface PagePack {
  readonly packApi: number;
  readonly viewers: Readonly<Record<string, ViewerFactory>>;
  readonly helpers: Readonly<Record<string, ParamHelperFactory>>;
}
