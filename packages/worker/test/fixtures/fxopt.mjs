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

// Test-only fixture primitive (WP M1.4): reads a pipeline option through `ctx.option` and returns it as `type:value`
// text, or `unset`. Plain JavaScript, so that a worker thread can import it.

/** `( bytes key:str -- str )` */
function option(_data, key, ctx) {
  const v = ctx.option(key);
  return v === undefined ? "unset" : `${typeof v}:${String(v)}`;
}

export const primitives = [
  {
    vocab: "fxopt",
    name: "option",
    effect: "( bytes key:str -- str )",
    fn: option,
    doc: "The value of a pipeline option (test fixture).",
    category: "Test",
  },
];
