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

// Type declarations for generate.mjs (the generator is plain JavaScript; see its header).

export interface OperatorParam {
  readonly name: string;
  readonly type: string;
  readonly shape?: string;
  readonly help: string;
  readonly optional?: boolean;
  readonly default?: unknown;
  readonly choices?: readonly string[];
  readonly min?: number;
  readonly max?: number;
  readonly minExclusive?: boolean;
}

export interface OperatorRow {
  readonly word: string;
  readonly glyph: string | null;
  readonly keyword: string;
  readonly aliases: readonly string[];
  readonly phrases?: readonly string[];
  readonly form: string;
  readonly astClass: string;
  readonly arity: "unary" | "base-step" | "binary";
  readonly slots: readonly string[];
  readonly category: string;
  readonly docKey: string;
  readonly docKeys: readonly string[];
  readonly help: string;
  readonly useWhen: string;
  /** Set by `resolveRows`: where the row's `doc` and `use-when` came from. */
  readonly docFrom?: "reference";
  readonly useWhenFrom?: "reference" | "table";
  readonly seeAlsoFrom?: "reference";
  readonly seeAlsoFrom?: "reference";
  readonly seeAlso: readonly string[];
  readonly sides?: string;
  readonly mirror?: string | null;
  readonly params: readonly OperatorParam[];
}

/** The repository-relative paths of the generated files. */
export const OUTPUTS: {
  readonly vocab: string;
  readonly printer: string;
  readonly help: string;
  readonly table: string;
};

export interface ReferenceSection {
  readonly name: string;
  readonly text: string;
}

/** The content of relix-reference.json (RELIX.md 10.1). */
export interface RelixReference {
  readonly format: 1;
  readonly source: {
    readonly name: string;
    readonly repository: string;
    readonly version: string;
    readonly tag: string;
    readonly commit: string;
    readonly path: string;
    readonly licence: string;
    readonly copyright: string;
  };
  readonly words: Readonly<Record<string, readonly string[]>>;
  readonly tasks: Readonly<Record<string, readonly string[]>>;
  readonly pages: Readonly<Record<string, { readonly sections: readonly ReferenceSection[] }>>;
}

/**
 * The operator rows of operators.json after the schema check, with `help` and `useWhen` taken from the reference where it
 * has them (`resolveRows`), the words.fth body and the reference.
 */
export function loadInputs(genDir?: string): {
  rows: OperatorRow[];
  fth: string;
  reference: RelixReference;
};

/** The rows with `doc` and `use-when` from the reference; throws when the reference is out of date or lacks a page. */
export function resolveRows(rows: readonly OperatorRow[], reference: RelixReference): OperatorRow[];

/** The doc keys that a page's `See Also` section links, resolved against the page's directory. */
export function seeAlsoKeys(
  pageKey: string,
  page: { readonly sections: readonly ReferenceSection[] },
): string[];

/** The words of the operator pages that the row's page links under `See Also` (RELIX.md 10.2). */
export function seeAlsoFromPage(
  row: Pick<OperatorRow, "word"> & { readonly docKeys: readonly string[] },
  reference: RelixReference,
): string[];

/** The `doc` of a page: its Description's first paragraph, cut at a sentence end to at most 2,000 code points. */
export function docFromPage(page: { readonly sections: readonly ReferenceSection[] }): string;

/** The `use-when` of a page from its task lines, or undefined when none fits in 160 code points. */
export function useWhenFromTasks(tasks: readonly string[] | undefined): string | undefined;

/** `text` cut at the last sentence end within `max` code points. */
export function cutAtSentence(text: string, max: number): string;

/** The names of the hand-written words in a words.fth body, in file order. */
export function handWrittenWords(fthBody: string): string[];

/** relix.fth for the given rows and words.fth body. */
export function renderVocab(rows: readonly OperatorRow[], fthBody: string): string;

/** The printer table as a JSON value. */
export function renderPrinter(rows: readonly OperatorRow[]): unknown;

/** The operator table as the source of `src/operators.generated.ts`. */
export function renderOperatorsModule(rows: readonly OperatorRow[]): string;

/** The help index as a JSON value. */
export function renderHelp(
  rows: readonly OperatorRow[],
  reference: { readonly name: string; readonly version: string; readonly commit: string },
): unknown;

/** Every generated file's exact text, keyed by repository-relative path. */
export function generate(genDir?: string): Promise<Map<string, string>>;

/** The generated paths whose content on disk differs from the given text (a missing file differs). */
export function staleOutputs(files: ReadonlyMap<string, string>, root?: string): string[];

/** True for an optional parameter with no default: its header is text whose empty value means absent. */
export function isTextOptional(p: OperatorParam): boolean;
