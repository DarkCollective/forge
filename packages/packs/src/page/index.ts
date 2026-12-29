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
 * The page side of the pack contract (PACKS.md section 4.5), the one definition: what a pack's page entry default-exports,
 * with the viewer contract (UI-TOOLKIT.md section 1.2), the parameter helper (section 3.2), the grid editor's format
 * (section 3.7), the text views and importers and the help pages. Both the app and the packs import these types from
 * here. The few DOM helpers that the viewers share are in `dom.ts`, and the helpers' call of the Worker in `check.ts`.
 * No import but types, and nothing from `@forge/worker` or the app: this module is in the page chunk.
 */
/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import type { ExtCheckAnswer, ExtCheckRequest } from "@forge/ops";

export type { ExtCheckAnswer, ExtCheckRequest };

/** The page API a pack must have been built for (`PACK_API` of `@forge/packs`). */
export const PAGE_PACK_API = 1;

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

/** Where a value is shown (UI-TOOLKIT.md section 1.1). */
export type ViewerPlace = "output" | "partial" | "paused" | "register";

export interface ViewerContext {
  readonly place: ViewerPlace;
  /** `ui.compact`. */
  readonly compact: boolean;
  /** Aborted when the node is removed: revoke object URLs, stop timers. */
  readonly signal: AbortSignal;
}

/** An op that turns the kind into bytes; it is offered by the "Convert to bytes" menu (section 1.5). */
export interface BytesOp {
  readonly op: string;
  readonly label: string;
}

/** What `download` returns: a file made from the value. */
export interface ViewerFile {
  readonly filename: string;
  readonly mime: string;
  readonly bytes: Uint8Array;
}

/** An op that makes a kind out of data the kind does not take, offered in the hint of a red row (section 2.2). */
export interface KindRepair {
  /** The type of the data the repair starts from: a tag (`bytes`) or `ext{kind}`. */
  readonly from: string;
  readonly op: string;
  readonly label: string;
}

export interface Viewer {
  /** The extension kind this viewer draws. */
  readonly kind: string;
  /** What people call it: "table", "relation", "rational number". */
  readonly noun: string;
  /** May throw: the host shows the text form. Must return an element, built by script. */
  render(output: ExtOutput, ctx: ViewerContext): HTMLElement;
  /** The shape in a few words ("4 columns, 12,408 rows"), for the "Data here" line and the badge. */
  summary?(output: ExtOutput): string | null;
  /** Default: `output.text`. */
  copyText?(output: ExtOutput): string;
  /** Default: `output.text` as UTF-8 in `forge-output.txt`. */
  download?(output: ExtOutput): ViewerFile | null;
  /** Ops that turn this kind into bytes (the "Convert to bytes" menu). */
  readonly bytesOps?: readonly BytesOp[];
  /** Ops that make this kind from other data (the hint of a red row). */
  readonly repairs?: readonly KindRepair[];
}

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

/** What the grid editor holds: text cells, with or without names over the columns. Every row has as many cells. */
export interface GridData {
  /** One name per column. Absent: the columns are numbered. */
  readonly names?: readonly string[];
  readonly rows: readonly (readonly string[])[];
  /** The format's own note of how the text was spelled, handed back to `write` (such as "markdown"). */
  readonly style?: string;
}

/** Something to say about the grid. An `error` keeps the grid from being used; a `note` does not. */
export interface GridIssue {
  readonly severity: "error" | "note";
  readonly message: string;
  /** 0-based; -1 is the row of names. */
  readonly row?: number;
  readonly column?: number;
}

export type GridRead =
  | { readonly ok: true; readonly grid: GridData; readonly note?: string }
  | { readonly ok: false; readonly message: string };

/**
 * A text form that the grid editor can read and write (UI-TOOLKIT.md section 3.7). The text stays the value: the grid
 * is read from it when the editor opens and written to it when the person says so. No method throws.
 */
export interface GridFormat {
  /** What the text is, for the dialog: "Relix table". */
  readonly label: string;
  /** Whether the columns have names. `optional`: the first row may be taken as names, and is a row of the text. */
  readonly names: "required" | "optional" | "none";
  readonly limits: {
    readonly rows: number;
    readonly columns: number;
    readonly cells: number;
    /** The longest text, in code points. */
    readonly chars?: number;
  };
  /** One sentence shown above the grid. */
  readonly hint?: string;
  /** Reads a text that is not blank. */
  read(text: string): GridRead;
  write(grid: GridData): string;
  issues(grid: GridData): readonly GridIssue[];
  /** A word per column for how its cells are read, such as "int"; "" shows nothing. */
  columnTypes?(grid: GridData): readonly string[];
}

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
  /**
   * The words on the button that opens the completions; when present, the field shows no columns line, no Run offer and
   * no row count. For completions that are not columns (functions, units). 1 to 40 characters, else it counts as absent.
   */
  readonly completeLabel?: string;
  tidy?(text: string, ctx: HelperContext): string;
  /**
   * The grid form of the parameter's text, when it has one; the field then offers the grid editor. The Input pane asks the
   * `matrix` helper with an empty `op` and `param`.
   */
  grid?(ctx: HelperContext): GridFormat | undefined;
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

/** A statement or an expression of the text that is not imported, with where it is (1-based). */
export interface ImportRefused {
  readonly kind: string;
  readonly line: number;
  readonly column: number;
  readonly message: string;
}

/** A name in the text that the text does not define: the person binds it to an input tab or a saved relation. */
export interface ImportName {
  readonly name: string;
  /** True when the text reads it from a source the browser cannot open: the choice is never made for the person. */
  readonly source: boolean;
  readonly detail: string;
}

/** One thing the text holds that can be imported (a query of a script). */
export interface ImportQuery {
  readonly id: string;
  readonly label: string;
  readonly line: number;
  readonly column: number;
  readonly names: readonly ImportName[];
  /** What in it has no step: while there is any, it cannot be imported. */
  readonly blocked: readonly ImportRefused[];
  readonly notes: readonly string[];
}

export type ImportAnalysis =
  | {
      readonly ok: false;
      readonly message: string;
      readonly line?: number;
      readonly column?: number;
    }
  | {
      readonly ok: true;
      readonly refused: readonly ImportRefused[];
      readonly queries: readonly ImportQuery[];
      /** The id of the query that is chosen unless the person picks another; null when there is none. */
      readonly defaultQuery: string | null;
    };

/** What a name is bound to: a tab (read by the pack's input step with this format) or a saved relation (its word). */
export type ImportBinding =
  | {
      readonly kind: "tab";
      readonly tab: string;
      readonly format?: string;
      readonly header?: boolean;
    }
  | { readonly kind: "saved"; readonly op: string };

export type ImportResult =
  | {
      readonly ok: true;
      readonly steps: readonly unknown[];
      readonly notes: readonly TextViewNote[];
    }
  | { readonly ok: false; readonly message: string };

/** The channel to the bake Worker, as a text view has it (`TextViewRequest.extView`). */
export type ImportExtView = NonNullable<TextViewRequest["extView"]>;

/** A text form that a pack reads into recipe steps: the "Import" dialog (RELIX.md section 9.2). */
export interface TextImporter {
  readonly id: string;
  /** The button that opens the dialog, and the name of the text form. */
  readonly title: string;
  /** The extensions of the files the dialog offers to open (the `accept` of a file input). */
  readonly accept: string;
  /** The formats of an input tab that a name may be bound with. */
  readonly formats: readonly string[];
  /** Reads the text and says what it holds, what is refused, and what has to be bound. Never rejects for a bad text. */
  analyse(
    text: string,
    extView: ImportExtView | undefined,
    signal: AbortSignal,
  ): Promise<ImportAnalysis>;
  /** Writes the steps of one query with the names bound as asked. */
  build(
    request: {
      readonly text: string;
      readonly query: string;
      readonly bindings: Readonly<Record<string, ImportBinding>>;
    },
    extView: ImportExtView | undefined,
    signal: AbortSignal,
  ): Promise<ImportResult>;
}

export type TextImporterFactory = () => TextImporter;

/** One section of a help page: the reference's own heading and its text, shown as plain text. */
export interface HelpPageSection {
  readonly name: string;
  readonly text: string;
}

/** The page of a pack's reference that an op cites. */
export interface HelpPage {
  readonly key: string;
  readonly sections: readonly HelpPageSection[];
}

export interface HelpPages {
  /** Where the text is from and under what licence, for the line under the pages. */
  readonly attribution: string;
  readonly pages: readonly HelpPage[];
}

/** The reference pages of the ops of one vocabulary (RELIX.md section 10.2). May reject. */
export interface HelpPageSource {
  pages(qname: string): Promise<HelpPages>;
}

export type HelpPageSourceFactory = () => HelpPageSource;

/** What a pack's page entry default-exports. */
export interface PagePack {
  readonly packApi: number;
  readonly viewers: Readonly<Record<string, ViewerFactory>>;
  readonly helpers: Readonly<Record<string, ParamHelperFactory>>;
  /** The text forms of a recipe that the pack prints, by id (optional). */
  readonly textViews?: Readonly<Record<string, TextViewFactory>>;
  /** The text forms the pack reads into recipe steps, by id (optional). */
  readonly textImporters?: Readonly<Record<string, TextImporterFactory>>;
  /** The reference pages that the help dialog shows for the pack's ops, by vocabulary name (optional). */
  readonly helpPages?: Readonly<Record<string, HelpPageSourceFactory>>;
}

export { el, lazySheet, plural } from "./dom.js";
export { workerCheck } from "./check.js";
