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

/** The tier-1 helper of an ext parameter. */
export interface ParamHelper {
  readonly kind: string;
  check(text: string, ctx: CheckContext): CheckResult;
  /** Tier 2, through the bake Worker. A rejected promise means the check could not run. */
  checkAsync?(text: string, ctx: CheckContext, signal: AbortSignal): Promise<CheckResult>;
  complete?(text: string, caret: number, ctx: CheckContext): readonly HelperCompletion[];
  tidy?(text: string, ctx: CheckContext): string;
  /** The grid form of the text, when the parameter has one. */
  grid?(ctx: CheckContext): GridFormat | undefined;
}

export type ParamHelperFactory = () => ParamHelper;

/** What a pack's page entry default-exports (PACKS.md section 4.5). */
/** One option of a text view, drawn by the dialog (a choice, or a switch). */
export interface TextViewOption {
  readonly id: string;
  readonly label: string;
  readonly kind: "choice" | "bool";
  /** The values of a choice, with the text the person reads. */
  readonly choices?: readonly { readonly value: string; readonly label: string }[];
  readonly default: string | boolean;
  /** One line under the option. */
  readonly hint?: string;
}

/** What the dialog gives a text view: the recipe, the input tabs and the options as the person set them. */
export interface TextViewRequest {
  readonly recipe: unknown;
  readonly tabs: readonly { readonly name: string; readonly bytes: Uint8Array }[];
  /** The name of the tab the recipe reads when it names none. */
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

/** What the text does not hold, as the dialog lists it. */
export interface TextViewNote {
  readonly message: string;
  /** Recipe step paths, `/steps/3`. */
  readonly paths: readonly string[];
}

export type TextViewResult =
  | { readonly ok: true; readonly text: string; readonly notes: readonly TextViewNote[] }
  | { readonly ok: false; readonly message: string; readonly notes: readonly TextViewNote[] };

/** A text form of the recipe that the pack prints: a tab of the "View as text" dialog (RELIX-LANES section 5.3). */
export interface TextView {
  readonly id: string;
  /** The tab's name. */
  readonly label: string;
  /** The label of the button that opens it, and the heading of the notes list. */
  readonly title: string;
  readonly notesHeading: string;
  /** True when the recipe has something this view can print. Pure and cheap: it runs on every recipe change. */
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

/** One section of a help page: the reference's own heading and its text, as plain text. */
export interface HelpPageSection {
  readonly name: string;
  readonly text: string;
}

/** The page of the reference that an op cites, as plain text in sections. */
export interface HelpPage {
  readonly key: string;
  readonly sections: readonly HelpPageSection[];
}

export interface HelpPages {
  /** Where the text is from, for the line under the page. */
  readonly attribution: string;
  /** The pages of the op, in order; none for an op the reference has no page for. */
  readonly pages: readonly HelpPage[];
}

/** The reference pages of the ops of one vocabulary (RELIX.md section 10.2). May reject: the dialog then says the text is unavailable. */
export interface HelpPageSource {
  pages(qname: string): Promise<HelpPages>;
}

export type HelpPageSourceFactory = () => HelpPageSource;

export interface PagePack {
  readonly packApi: number;
  readonly viewers: Readonly<Record<string, ViewerFactory>>;
  readonly helpers: Readonly<Record<string, ParamHelperFactory>>;
  /** The pack's text forms of a recipe, by id. Optional: a pack without any leaves it out. */
  readonly textViews?: Readonly<Record<string, TextViewFactory>>;
  /** The text forms the pack reads into recipe steps, by id (optional). */
  readonly textImporters?: Readonly<Record<string, TextImporterFactory>>;
  /** The reference pages shown by the help dialog, by vocabulary name (optional). */
  readonly helpPages?: Readonly<Record<string, HelpPageSourceFactory>>;
}
