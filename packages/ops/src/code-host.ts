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

/**
 * The host of `fl:run` (vocab/fl.fth): turns the text of a step into a quotation. Only the runtime can compile, and a
 * primitive has none, so whoever drives the run (the console, the baker) installs a host for it, keyed by the abort
 * signal as the variable host is (src/variable-host.ts).
 *
 * The code becomes one quotation and is called inside the run that asked for it, so the limits, the abort flag and the
 * denied effects of that run hold for it. It can define nothing: a definition would outlive the run.
 */
import { ForgeError, isForgeError, listLiteralTags, read } from "@forge/lang";
import type { AbortSignalLike, ForgeRuntime, SourcePos, Token, Value } from "@forge/lang";

export interface CodeHost {
  /** The quotation of `source`. Rejects with the error of the language, its place counted in `source`. */
  quotation(source: string): Promise<Value>;
}

/** What the console needs no prefix for (LANGUAGE.md section 5.3), so that a line from there runs here unchanged. */
export const CONSOLE_VOCABS: readonly string[] = Object.freeze(["var", "ask", "label"]);

/** The words that begin or end a definition, or change where names are looked up. */
const DEFINING: ReadonlySet<string> = new Set([
  ":",
  ";",
  "MEMO:",
  "META:",
  "ALIAS:",
  "CHOICE:",
  "PRIMITIVE",
  "IN:",
  "USING:",
  "VOCAB",
]);

const OPEN = "[ ";

function place(pos: SourcePos): string {
  return `line ${pos.line}, column ${pos.col}`;
}

function refuse(message: string, pos: SourcePos): ForgeError {
  return new ForgeError({
    code: "E_SYNTAX",
    message: `${place(pos)}: ${message}`,
    detail: { line: pos.line, col: pos.col },
  });
}

/** Throws unless `source` reads as the inside of one quotation. */
function checkCode(source: string): void {
  let tokens: Token[];
  try {
    tokens = read(source, { literalTags: new Set(listLiteralTags()) });
  } catch (e) {
    const pos = isForgeError(e) ? e.pos : null;
    if (!isForgeError(e) || pos === null) throw e;
    throw refuse(e.message, pos);
  }
  let depth = 0;
  for (const t of tokens) {
    if (t.kind === "lbracket") depth++;
    // a `]` of its own would end the quotation, and what follows it would run at once, outside the limits of the run
    else if (t.kind === "rbracket" && --depth < 0) throw refuse("this ] closes nothing", t.pos);
    else if (t.kind === "header" || (t.kind === "word" && DEFINING.has(t.text))) {
      throw refuse(
        `${t.kind === "header" ? "a definition" : t.text} cannot stand here: define words under My words, and use them here by name`,
        t.pos,
      );
    }
  }
  const last = tokens[tokens.length - 1];
  if (depth > 0 && last !== undefined) throw refuse("a [ is not closed", last.pos);
}

/** The host that compiles with `runtime`. Names are looked up as at the prompt of the console. */
export function createCodeHost(runtime: ForgeRuntime): CodeHost {
  return {
    async quotation(source) {
      checkCode(source);
      const using = CONSOLE_VOCABS.filter((v) => runtime.dictionary.vocab(v) !== undefined);
      // The line break ends a comment on the last line. Running this only puts the quotation on the stack.
      const r = await runtime.run(`${OPEN}${source}\n]`, {
        stack: [],
        scope: { current: "user", using },
      });
      const [value] = r.stack;
      if (r.ok && r.stack.length === 1 && value?.tag === "quot") return value;
      if (r.ok) throw new ForgeError({ code: "E_INTERNAL", message: "the code made no quotation" });
      const { error } = r;
      if (error.pos === null) throw error;
      const { line, col } = error.pos;
      const at = { ...error.pos, col: line === 1 ? Math.max(1, col - OPEN.length) : col };
      throw new ForgeError({
        code: error.code,
        message: `${place(at)}: ${error.message}`,
        detail: { ...error.detail, line: at.line, col: at.col },
      });
    },
  };
}

const hosts = new WeakMap<object, CodeHost>();

/** Installs the host for the run that owns `signal`; the returned function removes it. */
export function provideCodeHost(signal: AbortSignalLike, host: CodeHost): () => void {
  hosts.set(signal, host);
  return () => {
    if (hosts.get(signal) === host) hosts.delete(signal);
  };
}

export function codeHostFor(signal: AbortSignalLike | undefined): CodeHost | undefined {
  return signal === undefined ? undefined : hosts.get(signal);
}
