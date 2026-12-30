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
// The shape of the application state (UI.md section 3.2). This file is a shared contract: a change
// needs the orchestrator's agreement, because every pane reads it.
import type { Catalogue } from "@forge/ops";
import type { EncodingName } from "@forge/lang";
import type { PackIndex, Recipe, RecipeIssue } from "@forge/recipe";
import type { BakeResult, OutputValue } from "@forge/worker";
import type { LayoutState } from "./layout.js";

export type ThemePreference = "system" | "light" | "dark" | "contrast";
export type ResolvedTheme = "light" | "dark" | "contrast";

export type PaneId = "ops" | "recipe" | "input" | "output" | "console";
export type DialogId =
  | "share"
  | "save"
  | "open"
  | "fl"
  | "import"
  | "shortcuts"
  | "op-help"
  | "magic"
  | "packs"
  | "pack-offer"
  | "link-variables"
  | "grid";

/** Line ending shown and produced by the text editor of an input tab. */
export type EolName = "lf" | "crlf" | "cr";

/** One input document. The bytes are canonical; `encoding` and `eol` only say how the editor shows them. */
export interface InputTab {
  readonly id: string;
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly encoding: EncodingName;
  readonly eol: EolName;
}

export type CatalogueState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly catalogue: Catalogue }
  | { readonly status: "error"; readonly message: string };

export type BakeStatus =
  | "idle" // nothing baked yet
  | "queued" // a debounced auto-bake is waiting
  | "baking"
  | "paused" // stopped at a breakpoint or after a step
  | "done"
  | "failed"
  | "cancelled";

/** Written only by the bake controller (WP 3.6); everyone else reads it. */
export interface BakeState {
  readonly status: BakeStatus;
  /** The last finished result (kept while the next bake runs, so the output does not flash). */
  readonly result: BakeResult | null;
  /** Path of the step running now (progress events), or null. */
  readonly runningPath: string | null;
  readonly paused: {
    readonly path: string;
    readonly reason: "start" | "breakpoint" | "step";
    readonly data: OutputValue;
  } | null;
  readonly progress: { readonly done: number; readonly total: number } | null;
  /** Whole-call time of the last finished bake. */
  readonly elapsedMs: number | null;
  /** True when the recipe, input or user words changed after `result` was produced. */
  readonly stale: boolean;
}

export interface Settings {
  readonly theme: ThemePreference;
  readonly autoBake: boolean;
  readonly debounceMs: number;
}

/** The recipe document's relation to the library (WP 3.7). */
export interface DocState {
  /** Id of the saved recipe this document came from, or null. */
  readonly savedId: string | null;
  /** True when the recipe or its input changed since it was loaded or saved. */
  readonly dirty: boolean;
}

export interface HistoryState {
  readonly past: readonly Recipe[];
  readonly future: readonly Recipe[];
}

/** The two views of the recipe pane that the pane header switches between. */
export type RecipeView = "lanes" | "tree";

export interface UiState {
  readonly dialog: DialogId | null;
  /**
   * Qualified name of the operation the "op-help" dialog shows, or null. Transient: set by
   * `openOpHelp`, cleared when any dialog closes, never persisted and never put in a share link.
   */
  readonly helpOp: string | null;
  readonly consoleOpen: boolean;
  /** True below COMPACT_BREAKPOINT_PX: one pane at a time, chosen by `compactTab`. */
  readonly compact: boolean;
  readonly compactTab: PaneId;
  /** JSON pointer of the step whose parameter form is shown/focused, or null. */
  readonly selectedPath: string | null;
  /**
   * The view of the recipe pane (RELIX-LANES.md section 5): Lanes, the editor and the default, or Tree, the read-only
   * query plan. The compact layout always shows Lanes, whatever this says. Not persisted.
   */
  readonly recipeView: RecipeView;
  readonly resolvedTheme: ResolvedTheme;
  /** Text for the shared polite live region. `id` changes on every call so a repeat is re-announced. */
  readonly announcement: { readonly id: number; readonly text: string };
}

/** The states of PACKS.md section 7.3, plus the transient `loading` (UI-TOOLKIT.md section 6.4). */
export type PackStatus =
  "off" | "loading" | "on" | "failed" | "needs-review" | "unavailable" | "blocked";

export interface PacksState {
  /** True once the store has been read and the enabled packs' fragments loaded (or failed). */
  readonly ready: boolean;
  /** By pack id: every pack of the build, and every id the store holds a record of. */
  readonly status: Readonly<Record<string, PackStatus>>;
  /** The failure text of a `failed` pack, by id. Data: shown as text only. */
  readonly message: Readonly<Record<string, string>>;
  /** The enabled set: packs in state `on`, closed under `requires` (PACKS.md section 4.1). */
  readonly enabled: readonly string[];
  /** The index the validator reads (PACKS.md section 5.3), or null when this build has no packs. */
  readonly index: PackIndex | null;
  /** The core catalogue's version, which a recipe's `catalogue` stamp means (PACKS.md section 5.4), or null until known. */
  readonly coreVersion: string | null;
  /** False when browser storage is unavailable, so the enabled set lasts for this session only (section 7.1). */
  readonly persistent: boolean;
}

export interface AppState {
  readonly catalogue: CatalogueState;
  /** The pack manager's state (PACKS.md section 7). All packs are off by default. */
  readonly packs: PacksState;
  readonly recipe: Recipe;
  /** `validateRecipe(recipe, catalogue)` issues, recomputed on every recipe or catalogue change. */
  readonly issues: readonly RecipeIssue[];
  readonly history: HistoryState;
  readonly doc: DocState;
  readonly inputs: readonly InputTab[];
  readonly activeInputId: string;
  readonly bake: BakeState;
  readonly settings: Settings;
  readonly layout: LayoutState;
  readonly ui: UiState;
  /** Qualified names of favourite operations, in the order they were added. */
  readonly favourites: readonly string[];
  /** The persistent user words: one FL source unit (`IN: user` ...). Empty string = none. */
  readonly user: {
    readonly source: string;
    /** Why the user unit failed to load (reported by the console worker or the baker), or null. */
    readonly error: string | null;
  };
}
