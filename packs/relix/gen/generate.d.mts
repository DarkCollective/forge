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

/** The operator rows of operators.json, after the schema check, and the words.fth body. */
export function loadInputs(genDir?: string): { rows: OperatorRow[]; fth: string };

/** The names of the hand-written words in a words.fth body, in file order. */
export function handWrittenWords(fthBody: string): string[];

/** relix.fth for the given rows and words.fth body. */
export function renderVocab(rows: readonly OperatorRow[], fthBody: string): string;

/** The printer table as a JSON value. */
export function renderPrinter(rows: readonly OperatorRow[]): unknown;

/** The operator table as the source of `src/operators.generated.ts`. */
export function renderOperatorsModule(rows: readonly OperatorRow[]): string;

/** The help index as a JSON value. */
export function renderHelp(rows: readonly OperatorRow[]): unknown;

/** Every generated file's exact text, keyed by repository-relative path. */
export function generate(genDir?: string): Promise<Map<string, string>>;

/** The generated paths whose content on disk differs from the given text (a missing file differs). */
export function staleOutputs(files: ReadonlyMap<string, string>, root?: string): string[];

/** True for an optional parameter with no default: its header is text whose empty value means absent. */
export function isTextOptional(p: OperatorParam): boolean;
