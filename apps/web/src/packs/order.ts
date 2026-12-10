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

/** Packs in the order the manager lists them: Relix first, the others in the order given (the registry's). */
export function orderPacks<T extends { readonly id: string }>(packs: readonly T[]): T[] {
  return [...packs.filter((p) => p.id === "relix"), ...packs.filter((p) => p.id !== "relix")];
}
