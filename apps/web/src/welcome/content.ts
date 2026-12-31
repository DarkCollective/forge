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
// What the welcome of the empty pipeline says (UI.md section 1.8). Data only, so a test can check that every page it
// links to is one the build makes.

export interface WelcomeLink {
  readonly label: string;
  readonly href: string;
}

export interface WelcomeTopic {
  readonly id: string;
  readonly title: string;
  readonly text: string;
  readonly links: readonly WelcomeLink[];
}

const guide = (pack: string, slug: string): string => `/packs/${pack}/guides/${slug}/`;

export const WELCOME_LEAD =
  "Decode data, work on ciphers, do exact maths and query tables. It all runs in your browser: nothing you type or open is sent anywhere.";

export const WELCOME_TOPICS: readonly WelcomeTopic[] = [
  {
    id: "decode",
    title: "Decode and inspect",
    text: "Base64, hex, gzip, tokens, certificates, images and program files. Paste something, and Detect suggests what it is.",
    links: [
      { label: "What does this bearer token claim?", href: "/examples/jwt-claims/" },
      { label: "What is in this gzipped log line?", href: "/examples/gunzip-log/" },
    ],
  },
  {
    id: "ciphers",
    title: "Ciphers and hashes",
    text: "Modern ciphers and checksums, machines such as Enigma, and tools for breaking classical ciphers.",
    links: [
      {
        label: "What kind of ciphertext do I have?",
        href: guide("cryptanalysis", "what-kind-of-ciphertext"),
      },
      { label: "Does this file match its checksum?", href: "/examples/sha256-download/" },
    ],
  },
  {
    id: "maths",
    title: "Maths and units",
    text: "Exact fractions, algebra, calculus, matrices, statistics and units, on a stack with undo. If you miss your RPN calculator, start here.",
    links: [
      { label: "How do I use the calculator?", href: "/calculator/" },
      { label: "How do I solve an equation?", href: guide("solving", "solve-an-equation") },
      { label: "How do I integrate a function?", href: guide("calculus", "integrate-a-function") },
      { label: "How do I calculate with units?", href: guide("qty", "convert-units") },
    ],
  },
  {
    id: "tables",
    title: "Tables and logs",
    text: "Filter, join and group CSV, JSON and log lines with Relix queries.",
    links: [
      {
        label: "Which pages are hit most for each status?",
        href: "/examples/access-log-top-pages/",
      },
      { label: "How do I ask a question about a table?", href: guide("relix", "table-question") },
    ],
  },
];

export const WELCOME_MORE: readonly WelcomeLink[] = [
  { label: "All examples", href: "/examples/" },
  { label: "Guides and packs", href: "/packs/" },
  { label: "Every operation", href: "/ops/" },
];

/** The packs of the calculator button, without those they bring with them. The solver form needs `eqlib`. */
export const CALCULATOR_PACKS: readonly string[] = [
  "calculus",
  "solving",
  "linalg",
  "statistics",
  "constants",
  "eqlib",
];

/** The least height of the console as a calculator, in px: room for several levels of the stack. */
export const CALCULATOR_HEIGHT = 400;

/** Lines to try in the console once the calculator is on, with what each leaves on the stack. */
export const CALCULATOR_TRY: readonly { readonly line: string; readonly gives: string }[] = [
  { line: "3 4 + 5 *", gives: "35" },
  { line: 'rat"1/3" rat"1/6" +', gives: "1/2" },
  { line: 'qty"2[km]" qty"300[m]" +', gives: "23/10[km]" },
  { line: 'sym"x^3" "x" 1 calculus:deriv', gives: "3*x^2" },
];
