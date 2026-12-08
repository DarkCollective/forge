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
// Where the Relix reference lives on the Relix website. One place for the rule: the generated reference pages of the
// `relix:` words (build.ts) and the help dialog (ops/forge-op-help.ts) both build their links with it. Pure.

/** The origin of the Relix website. */
export const RELIX_SITE = "https://relix.darkcollective.com";

/** The host of the Relix website, as the pages name it beside an external link. */
export const RELIX_HOST = "relix.darkcollective.com";

const REFERENCE_ROOT = `${RELIX_SITE}/reference/`;

/**
 * The address of a reference page on the Relix website: the page's key in the reference file (`operators/rolling.md`) with
 * the trailing `.md` written `.html`. A key that does not end in `.md` or has no safe path gives null.
 */
export function relixReferenceUrl(docKey: string): string | null {
  if (!/^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*\.md$/.test(docKey)) return null;
  return `${REFERENCE_ROOT}${docKey.slice(0, -3)}.html`;
}
