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
 * What the page and the Worker say to each other for "Import Relix" (RELIX.md section 9.2). The page holds no engine, so it
 * asks the bake Worker through the generic `ext.view` request, with `IMPORT_KIND` as the kind. The payload is JSON text of an
 * `ImportPayload`; the answer's `text` is JSON text of an `AnalyseAnswer` or a `BuildAnswer`. Both sides read these types.
 */

/** The `kind` of the `ext.view` requests of the importer. */
export const IMPORT_KIND = "relix-import";

/** The longest script that is read: the same bound that the engine's parser works under. */
export const MAX_IMPORT_CHARS = 1_000_000;

/** What a free name is bound to. The Worker writes the step; the page never sends one. */
export type WireBinding =
  | {
      readonly kind: "tab";
      readonly tab: string;
      readonly format?: string;
      readonly header?: boolean;
    }
  | { readonly kind: "saved"; readonly op: string };

export interface AnalysePayload {
  readonly request: "analyse";
  readonly text: string;
}

export interface BuildPayload {
  readonly request: "build";
  readonly text: string;
  /** The id of the query to import (`WireQuery.id`). */
  readonly query: string;
  /** By the free name; a name with no entry becomes `relix:input tab=<name>`. */
  readonly bindings: Readonly<Record<string, WireBinding>>;
}

export type ImportPayload = AnalysePayload | BuildPayload;

/** A statement or an expression that is not imported, with where it is. */
export interface WireRefused {
  readonly kind: string;
  readonly line: number;
  readonly column: number;
  readonly message: string;
}

/** A relation name that the script does not define: it is bound to an input tab or a saved relation. */
export interface WireName {
  readonly name: string;
  /** True for a source of a kind the browser has no connector for (a file, a database): the choice is never made for the user. */
  readonly source: boolean;
  readonly detail: string;
}

export interface WireQuery {
  readonly id: string;
  readonly label: string;
  readonly line: number;
  readonly column: number;
  readonly names: readonly WireName[];
  /** Expressions of this query that have no step (the query cannot be imported while there are any). */
  readonly blocked: readonly WireRefused[];
  readonly notes: readonly string[];
}

export type AnalyseAnswer =
  | {
      readonly ok: false;
      readonly message: string;
      readonly line?: number;
      readonly column?: number;
    }
  | {
      readonly ok: true;
      /** The statements that are not imported, in script order. */
      readonly refused: readonly WireRefused[];
      readonly queries: readonly WireQuery[];
      /** The last query, or null when the script has none. */
      readonly defaultQuery: string | null;
    };

export type BuildAnswer =
  | {
      readonly ok: true;
      readonly steps: readonly unknown[];
      readonly notes: readonly { readonly message: string; readonly paths: readonly string[] }[];
    }
  | { readonly ok: false; readonly message: string };
