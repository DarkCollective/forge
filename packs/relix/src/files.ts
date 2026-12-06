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
 * The one module of the relix pack that reads a non-JS file (PACKS.md section 3.4, section 8.5): the Relix reference pages of
 * the help dialog (`gen/relix-reference.json`, RELIX.md section 10.2). It is about 400 kB, so it is a file and not a chunk: the
 * bundler emits it as a hashed asset of the build, `new URL(..., import.meta.url)` names it, and it is fetched when a Relix
 * word's help is first opened. The page chunk and `budget.page` do not count it.
 */

/** The parsed reference file. Rejects when the asset cannot be fetched or parsed. */
export async function fetchReference(): Promise<unknown> {
  const url = new URL("../gen/relix-reference.json", import.meta.url);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
