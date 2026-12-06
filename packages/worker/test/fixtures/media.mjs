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

// Test-only fixture primitive of a pretend pack (PACKS.md section 6): it carries the capability label `+media`.
export const primitives = [
  {
    vocab: "fxm",
    name: "grab",
    effect: "( bytes -- bytes )",
    fn: (data) => data.slice(),
    effects: ["+media"],
    doc: "Return a copy of the data (test fixture).",
    category: "Test",
  },
];
