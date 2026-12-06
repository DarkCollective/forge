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

// Type declarations for reference.mjs (plain JavaScript; see its header).

import type { OperatorRow, RelixReference, ReferenceSection } from "./generate.mjs";

export const REFERENCE_FILE: string;
export const DEFAULT_CORE: string;
export const PINNED_COMMIT: string;
export const PAGES_PATH: string;

/** Splits a page of the reference into its `# Name:` sections. */
export function splitPage(text: string, key: string): ReferenceSection[];

/** The first paragraph of a section as one line. */
export function firstParagraph(text: string): string;

/** The questions of `operators-by-task.md` per doc key. */
export function readTasks(text: string): Record<string, string[]>;

/** The commit a relix-core tree is at, read from its `.git` files. */
export function readCommit(core: string): string;

/** The relix-core version the pack's engine is built against. */
export function pinnedVersion(root?: string): string;

/** The reference of the pages that `rows` cite, read from the tree at `core`. */
export function buildReference(
  core: string,
  rows: readonly OperatorRow[],
  version: string,
  commit: string,
): RelixReference;
