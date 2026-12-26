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
import { readPacks } from "../src/pages/content-fs";
import { opNames } from "../src/pages/examples-fs";

const PACKS = readPacks();

/**
 * The exact label of the offer's primary button for a pipeline whose packs are all off (UI-TOOLKIT.md section 6.5):
 * with several packs it names each pack that the pipeline itself uses, in order of first use (its operations, then its
 * options by key). A pack that is only required by another one is not named.
 */
export function turnOnLabel(recipe: unknown): string {
  const options = (recipe as { options?: Record<string, unknown> }).options ?? {};
  const used = new Set<string>();
  for (const op of opNames(recipe)) {
    const vocab = op.slice(0, op.indexOf(":"));
    const pack = PACKS.find((p) => p.vocabularies.includes(vocab));
    if (pack !== undefined) used.add(pack.name);
  }
  for (const key of Object.keys(options).sort()) {
    const pack = PACKS.find((p) => key.startsWith(`${p.id}.`));
    if (pack !== undefined) used.add(pack.name);
  }
  const names = [...used];
  if (names.length <= 1) return "Turn on and open";
  return `Turn on ${names.slice(0, -1).join(", ")} and ${names[names.length - 1] ?? ""} and open`;
}
