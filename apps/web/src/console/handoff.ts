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

// A line that another part of the page puts at the prompt. The console may not be open yet, so the line waits here.
import type { PromptLine } from "./from-pipeline.js";

let waiting: PromptLine | null = null;
const listeners = new Set<() => void>();

export function offerLine(line: PromptLine): void {
  waiting = line;
  for (const f of listeners) f();
}

/** The waiting line, once. */
export function takeLine(): PromptLine | null {
  const line = waiting;
  waiting = null;
  return line;
}

export function onLine(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
