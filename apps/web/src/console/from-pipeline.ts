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

// "Open in console" (UI.md section 5.9): a pipeline as one line for the prompt, with its input in front. Pure.
import { read } from "@forge/lang";
import { bytesLiteral, stringLiteral } from "@forge/recipe";

/** More than this is no help on one line: the line then comes without the input. */
export const MAX_TEXT = 2000;
export const MAX_BYTES = 500;

export interface PromptLine {
  readonly line: string;
  /** What the person has to know before pressing Enter. */
  readonly notes: readonly string[];
}

/** The input as a value is written, or null when it is too long for a line. */
function inputLiteral(input: Uint8Array): string | null {
  if (input.length > MAX_TEXT * 4) return null;
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(input);
    return text.length > MAX_TEXT ? null : stringLiteral(text);
  } catch {
    return input.length > MAX_BYTES ? null : bytesLiteral(input);
  }
}

/**
 * `text` is what `compileRecipe` gives: comment lines, then `: main ( bytes -- any )`, the steps, and `;`. Comments go,
 * as they would hide the rest of a line, and with them the steps that are off. The prompt has no place for a local name
 * or an early exit, so a pipeline with a Variable or a Return becomes a word, `pipeline`, and a call of it.
 */
export function promptLine(text: string, input: Uint8Array): PromptLine {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.startsWith(": "));
  const end = lines.lastIndexOf(";");
  const words = lines.slice(start + 1, end).flatMap((l) =>
    read(l)
      .filter((t) => t.kind !== "eof")
      .map((t) => t.text),
  );
  const notes: string[] = [];
  const data = inputLiteral(input);
  if (data === null)
    notes.push("The input is too long for one line, so it is left out: put a value in front.");
  if (words.includes("input:tab"))
    notes.push("It reads another input tab, and the console has none: that step will fail here.");
  if (words.includes("var:sto")) notes.push("It stores a variable when you press Enter.");
  const body = words.join(" ");
  const needsWord = words.includes(":>") || words.includes("core:exit");
  const parts = needsWord
    ? [`: pipeline ( bytes -- any ) ${body} ;`, data ?? "", "pipeline"]
    : [data ?? "", body];
  const line = parts.filter((p) => p !== "").join(" ");
  // without the input the cursor belongs in front, and a space keeps what is typed there apart
  return { line: data === null && !needsWord ? ` ${line}` : line, notes };
}
