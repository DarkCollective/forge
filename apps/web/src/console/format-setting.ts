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
// The choice of how numbers are shown in the console and the solver form (UI.md section 5.5): its commands at the prompt
// and the kv row that keeps it. It changes what is shown, never a value.
import { getKv, setKv, type Database } from "../persist/db.js";
import {
  MAX_NUMBER_DIGITS,
  NUMBER_STYLES,
  formatNumbers,
  type NumberFormat,
  type NumberStyle,
} from "./number-format.js";

export const KV_NUMBER_FORMAT = "console-number-format";

export const STANDARD_FORMAT: NumberFormat = { style: "standard", digits: 4 };

export const STYLE_LABELS: Readonly<Record<NumberStyle, string>> = {
  standard: "Standard",
  significant: "Significant digits",
  fixed: "Fixed",
  scientific: "Scientific",
  engineering: "Engineering",
};

/** The command of each style at the prompt, and the digits it takes when none are given. */
export const FORMAT_COMMANDS: Readonly<Record<string, NumberFormat>> = {
  ".std": STANDARD_FORMAT,
  ".sig": { style: "significant", digits: 12 },
  ".fix": { style: "fixed", digits: 2 },
  ".sci": { style: "scientific", digits: 4 },
  ".eng": { style: "engineering", digits: 3 },
};

const isDigits = (n: unknown): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= MAX_NUMBER_DIGITS;

/** A stored or typed format, or undefined for what is not one. Storage is untrusted input. */
export function asNumberFormat(value: unknown): NumberFormat | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { style, digits } = value as { style?: unknown; digits?: unknown };
  const known = NUMBER_STYLES.find((s) => s === style);
  return known !== undefined && isDigits(digits) ? { style: known, digits } : undefined;
}

/** The format that a command such as `.fix 3` asks for; the message for one that is not understood. */
export function formatCommand(command: string, args: string): NumberFormat | string {
  const base = FORMAT_COMMANDS[command];
  if (base === undefined) return `unknown command ${command}`;
  if (args === "") return base;
  const digits = /^\d{1,3}$/.test(args) ? Number(args) : undefined;
  if (base.style === "standard" || !isDigits(digits)) {
    return base.style === "standard"
      ? ".std takes no digits"
      : `write ${command} and 0 to ${MAX_NUMBER_DIGITS} digits, such as ${command} ${base.digits}`;
  }
  return { style: base.style, digits };
}

export function describeFormat({ style, digits }: NumberFormat): string {
  const n = `${digits} ${digits === 1 ? "digit" : "digits"}`;
  switch (style) {
    case "standard":
      return "standard, with all their digits";
    case "significant":
      return `${n.replace("digit", "significant digit")}`;
    case "engineering":
      return `engineering, ${n} after the first`;
    default:
      return `${style}, ${n} after the point`;
  }
}

/** The text of a value as it is shown. */
export const showNumbers = (text: string, format: NumberFormat): string =>
  formatNumbers(text, format, { values: true });

export interface FormatStore {
  load(): Promise<NumberFormat>;
  save(format: NumberFormat): Promise<void>;
}

export function createFormatStore(open: () => Promise<Database>): FormatStore {
  return {
    async load() {
      return (
        asNumberFormat(await getKv<unknown>(await open(), KV_NUMBER_FORMAT)) ?? STANDARD_FORMAT
      );
    },
    async save({ style, digits }) {
      await setKv(await open(), KV_NUMBER_FORMAT, { style, digits });
    },
  };
}
