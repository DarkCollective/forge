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

// The functions that the console's menu offers (UI.md section 5.8). Two sources: the words written down here, which are
// those a calculator user wants and the catalogue does not list, and the operations of the catalogue, whose text comes from
// their own metadata. A test runs every example below, and compares what an entry needs with the effect of its word.
import type { Catalogue, CatalogueOp } from "@forge/ops";
import { paramLiteral } from "@forge/recipe";
import type { ParamValue } from "@forge/recipe";

/** One thing that a function takes, deepest on the stack first. */
export interface Need {
  readonly name: string;
  readonly note: string;
}

export interface MenuItem {
  /** What the list shows and the inspector knows. */
  readonly word: string;
  /** One sentence. */
  readonly says: string;
  /** What its documentation says after that. */
  readonly more?: string;
  readonly needs: readonly Need[];
  /** What goes to the prompt, before the cursor and after it. */
  readonly insert: readonly [before: string, after: string];
  readonly example: string;
  /** How its first value is written when that is not in `insert`, with `_` for the cursor; absent when there is none. */
  readonly data?: string;
}

export interface Subject {
  readonly name: string;
  readonly items: readonly MenuItem[];
  /** The pack that it needs, when that is off: there are no items then. */
  readonly off?: PackRef;
}

interface PackRef {
  readonly id: string;
  readonly title: string;
}

/** `[word, what it does, what it takes, an example, what to insert]`: the last one is the word if absent, and `_` marks the cursor. */
export type Written = readonly [
  word: string,
  says: string,
  needs: readonly string[],
  example: string,
  insert?: string,
];

export interface WrittenSubject {
  readonly name: string;
  readonly pack?: PackRef;
  /** A name alone is an operation of the catalogue. */
  readonly words?: readonly (Written | string)[];
  /** All the operations of these vocabularies follow the words. */
  readonly vocabs?: readonly string[];
}

const TWO = ["a number", "a number"];
const WHOLES = ["a whole number", "a whole number"];
const MATHS: PackRef = { id: "math", title: "Maths" };
/** Operations that only a pipeline needs: the console has a word for the same. */
const LEFT_OUT: ReadonlySet<string> = new Set(["var:recall", "fl:run"]);
const ANGLE = ["an angle in radians"];

export const SUBJECTS: readonly WrittenSubject[] = [
  {
    name: "Stack",
    words: [
      ["dup", "Copy the top", ["a value"], "5 dup *"],
      ["drop", "Remove the top", ["a value"], "1 2 drop"],
      ["swap", "Exchange the top two", ["a value", "a value"], "2 10 swap -"],
      ["over", "Copy the second to the top", ["a value", "a value"], "3 4 over"],
      ["rot", "Move the third to the top", ["a value", "a value", "a value"], "1 2 3 rot"],
      ["-rot", "Move the top to the third place", ["a value", "a value", "a value"], "1 2 3 -rot"],
      ["nip", "Remove the second", ["a value", "a value"], "1 2 nip"],
      ["dup2", "Copy the top two", ["a value", "a value"], "1 2 dup2"],
      ["depth", "How many values there are", [], "7 8 depth"],
      ["clear", "Remove everything", [], "1 2 3 clear"],
    ],
  },
  {
    name: "Variables",
    words: [
      ["sto", "Store a value under a name", ["a value", "the name"], '5 "A" sto', '"_" sto'],
      ["rcl", "Bring back a stored value", ["the name"], '5 "A" sto "A" rcl', '"_" rcl'],
      ["purge", "Delete a stored value", ["the name"], '5 "A" sto "A" purge', '"_" purge'],
      ["vars", "The names of all stored values", [], "vars"],
      [
        "algebra:define",
        "Store a formula as a function",
        ["the function, as in F(x)=x^2+1"],
        '"F(x)=x^2+1" algebra:define',
        '"_" algebra:define',
      ],
    ],
  },
  {
    name: "Arithmetic",
    words: [
      ["+", "Add", TWO, "2 3 +"],
      ["-", "Subtract the top from the second", TWO, "10 4 -"],
      ["*", "Multiply", TWO, "6 7 *"],
      ["/", "Divide the second by the top", TWO, "7 2 /"],
      ["div", "Divide whole numbers, rounding down", WHOLES, "17 5 div"],
      ["mod", "What is left of whole numbers after dividing", WHOLES, "17 5 mod"],
      ["divmod", "The quotient and what is left", WHOLES, "17 5 divmod"],
      ["neg", "Change the sign", ["a number"], "5 neg"],
      ["abs", "The size without the sign", ["a number"], "-5 abs"],
      ["min", "The smaller of two", TWO, "3 8 min"],
      ["max", "The larger of two", TWO, "3 8 max"],
      "calc:remainder",
      "calc:percent",
      "calc:percent-share",
      "calc:random",
    ],
  },
  {
    name: "Fractions and rounding",
    pack: MATHS,
    words: [
      ['rat""', "Write an exact fraction", [], 'rat"1/3" rat"1/6" +', 'rat"_"'],
      [
        "rat:ratio",
        "Divide exactly",
        ["a whole number or fraction", "a whole number or fraction"],
        "6 4 rat:ratio",
      ],
      ["rat:num", "The top of a fraction", ["a fraction"], 'rat"3/4" rat:num'],
      ["rat:den", "The bottom of a fraction", ["a fraction"], 'rat"3/4" rat:den'],
      ["math:exact", "A decimal as the exact fraction it is", ["a number"], "0.125 math:exact"],
      ["math:>num", "An exact value as a decimal", ["a value"], 'rat"1/3" math:>num'],
      ["round", "The nearest whole number", ["a number"], "2.5 round"],
      ["floor", "Round down", ["a number"], "2.7 floor"],
      ["ceil", "Round up", ["a number"], "2.1 ceil"],
      [
        "math:round-to",
        "Round to some decimal places",
        ["a number", "how many places"],
        "2.675 2 math:round-to",
      ],
      ["math:trunc", "What stands before the point", ["a number"], "-3.7 math:trunc"],
      ["math:frac", "What stands after the point", ["a number"], "3.75 math:frac"],
      ["math:sign", "The sign: -1, 0 or 1", ["a number"], "-3.7 math:sign"],
      ["math:exponent", "The power of ten of the first digit", ["a number"], "1234 math:exponent"],
      "calc:fraction",
      "calc:pi-fraction",
      "calc:approximate",
      "calc:round",
      "calc:number-part",
      "calc:format-numbers",
    ],
  },
  {
    name: "Powers and logarithms",
    words: [
      ["sqrt", "Square root", ["a number"], "2 sqrt"],
      ["pow", "A whole power", ["a number", "a whole power"], "2 10 pow"],
      ["fpow", "Any power, as a decimal", ["a number", "the power"], "2 0.5 fpow"],
      ["exp", "e to a power", ["the power"], "1 exp"],
      ["ln", "Natural logarithm", ["a number"], "10 ln"],
      ["log10", "Logarithm to base 10", ["a number"], "1000 log10"],
      ["log2", "Logarithm to base 2", ["a number"], "1024 log2"],
      ["math:root", "Cube root or any other", ["a number", "which root"], "-8 3 math:root"],
      [
        "math:expm1",
        "e to a power less 1, for a power near 0",
        ["a decimal"],
        "0.000001 math:expm1",
      ],
      ["math:log1p", "Logarithm of 1 plus a small number", ["a decimal"], "0.000001 math:log1p"],
      "calc:root",
    ],
  },
  {
    name: "Trigonometry",
    words: [
      ["sin", "Sine", ANGLE, "pi 6 / sin"],
      ["cos", "Cosine", ANGLE, "pi 3 / cos"],
      ["tan", "Tangent", ANGLE, "pi 4 / tan"],
      ["asin", "The angle with this sine, in radians", ["a number from -1 to 1"], "0.5 asin"],
      ["acos", "The angle with this cosine, in radians", ["a number from -1 to 1"], "0.5 acos"],
      ["atan", "The angle with this tangent, in radians", ["a number"], "1 atan"],
      ["atan2", "The angle of a point, in radians", ["y", "x"], "1 1 atan2"],
      ["sinh", "Hyperbolic sine", ["a number"], "1 sinh"],
      ["cosh", "Hyperbolic cosine", ["a number"], "1 cosh"],
      ["tanh", "Hyperbolic tangent", ["a number"], "1 tanh"],
      ["pi", "The number pi", [], "pi 180 /"],
    ],
  },
  {
    name: "Complex numbers",
    pack: MATHS,
    words: [
      [
        "cplx:make",
        "From the real and the imaginary part",
        ["the real part", "the imaginary part"],
        "3 4 cplx:make",
      ],
      [
        "cplx:polar",
        "From the size and the angle",
        ["the size", "the angle"],
        "2.0 0.5 cplx:polar",
      ],
      ["math:re", "The real part", ["a complex number"], "3 4 cplx:make math:re"],
      ["math:im", "The imaginary part", ["a complex number"], "3 4 cplx:make math:im"],
      ["abs", "The size", ["a complex number"], "3 4 cplx:make abs"],
      ["math:arg", "The angle", ["a complex number"], "3.0 4.0 cplx:make math:arg"],
      ["math:conj", "The conjugate", ["a complex number"], "3 4 cplx:make math:conj"],
      "calc:complex",
      "calc:polar",
      "calc:rect",
    ],
  },
  {
    name: "Matrices and vectors",
    pack: MATHS,
    words: [
      [
        'matrix""',
        "Write a matrix, or a vector such as [1 2 3]",
        [],
        'matrix"[[2, 1], [1, 3]]"',
        'matrix"_"',
      ],
      ["matrix:det", "Determinant", ["a square matrix"], 'matrix"[[2, 1], [1, 3]]" matrix:det'],
      ["matrix:inv", "Inverse", ["a square matrix"], 'matrix"[[2, 1], [1, 3]]" matrix:inv'],
      [
        "matrix:transpose",
        "Rows become columns",
        ["a matrix"],
        'matrix"[[1, 2], [3, 4]]" matrix:transpose',
      ],
      [
        "matrix:trace",
        "The sum of the diagonal",
        ["a square matrix"],
        'matrix"[[1, 2], [3, 4]]" matrix:trace',
      ],
      [
        "matrix:solve",
        "Solve a x = b",
        ["the matrix a", "the vector b"],
        'matrix"[[2, 1], [1, 3]]" matrix"[3 5]" matrix:solve',
      ],
      [
        "matrix:dot",
        "Dot product",
        ["a vector", "a vector"],
        'matrix"[1 2 3]" matrix"[4 5 6]" matrix:dot',
      ],
      [
        "matrix:cross",
        "Cross product",
        ["a vector of 3", "a vector of 3"],
        'matrix"[1 0 0]" matrix"[0 1 0]" matrix:cross',
      ],
      ["matrix:vnorm", "The length of a vector", ["a vector"], 'matrix"[3 4]" matrix:vnorm'],
      ["matrix:identity", "The identity matrix", ["its size"], "3 matrix:identity"],
      ["matrix:rows", "How many rows", ["a matrix"], 'matrix"[[1, 2, 3], [4, 5, 6]]" matrix:rows'],
      [
        "matrix:cols",
        "How many columns",
        ["a matrix"],
        'matrix"[[1, 2, 3], [4, 5, 6]]" matrix:cols',
      ],
      [
        "matrix:at",
        "One cell",
        ["a matrix", "its row, from 0", "its column, from 0"],
        'matrix"[[1, 2], [3, 4]]" 0 1 matrix:at',
      ],
      [
        "matrix:map",
        "Do something to every cell",
        ["a matrix", "what to do"],
        'matrix"[1 2 3]" [ dup * ] matrix:map',
        "[ _ ] matrix:map",
      ],
      ["matrix:to-list", "The cells as a list", ["a matrix"], 'matrix"[1 2 3]" matrix:to-list'],
      [
        "matrix:from-list",
        "A matrix from a list of rows",
        ["a list of lists"],
        "{ { 1 2 } { 3 4 } } matrix:from-list",
      ],
      "calc:det",
      "calc:inverse",
      "calc:transpose",
      "calc:trace",
      "calc:multiply",
      "calc:solve",
      "calc:show-matrix",
      "calc:matrix-text",
    ],
  },
  {
    name: "Linear algebra",
    pack: { id: "linalg", title: "Linear algebra" },
    vocabs: ["linalg"],
  },
  {
    name: "Formulas",
    pack: { id: "symbolic", title: "Symbolic algebra" },
    words: [
      ['sym""', "Write a formula", [], 'sym"2*x+1" sym"x" +', 'sym"_"'],
      ["sym:sides", "The two sides of an equation", ["an equation"], 'sym"x+1=5" sym:sides'],
      [
        "sym:eq",
        "An equation from two sides",
        ["a formula", "a formula"],
        'sym"x+1" sym"5" sym:eq',
      ],
      [
        "sym:coeffs",
        "The coefficients, the constant first",
        ["a polynomial", "the letter"],
        'sym"3*x^2+1" "x" sym:coeffs',
        '"_" sym:coeffs',
      ],
    ],
    vocabs: ["algebra"],
  },
  {
    name: "Equations",
    pack: { id: "solving", title: "Solving" },
    vocabs: ["solving"],
  },
  {
    name: "Equation library",
    pack: { id: "eqlib", title: "Equation library" },
    vocabs: ["eqlib", "engineering"],
  },
  {
    name: "Dimensional analysis",
    pack: { id: "dimensions", title: "Dimensional analysis" },
    vocabs: ["dimensions"],
  },
  {
    name: "Chemistry",
    pack: { id: "chemistry", title: "Chemistry" },
    vocabs: ["chemistry"],
  },
  {
    name: "Calculus",
    pack: { id: "calculus", title: "Calculus" },
    words: [
      [
        "calculus:deriv",
        "Derivative",
        ["a formula", "the letter", "how many times"],
        'sym"x^3" "x" 1 calculus:deriv',
        '"_" 1 calculus:deriv',
      ],
      [
        "calculus:integrate",
        "Integral without limits",
        ["a formula", "the letter"],
        'sym"x^2" "x" calculus:integrate',
        '"_" calculus:integrate',
      ],
      [
        "calculus:integrate-def",
        "Integral between two limits, exactly",
        ["a formula", "the letter", "from", "to"],
        'sym"x^2" "x" 0 1 calculus:integrate-def',
        '"_" 0 1 calculus:integrate-def',
      ],
      [
        "calculus:taylor-of",
        "Taylor polynomial",
        ["a formula", "the letter", "about which point", "up to which power"],
        'sym"exp(x)" "x" 0 3 calculus:taylor-of',
        '"_" 0 3 calculus:taylor-of',
      ],
      [
        "calculus:sum-of",
        "Sum of a formula",
        ["a formula", "the letter", "from", "to"],
        'sym"k^2" "k" 1 10 calculus:sum-of',
        '"_" 1 10 calculus:sum-of',
      ],
    ],
    vocabs: ["calculus"],
  },
  {
    name: "Statistics",
    pack: { id: "statistics", title: "Statistics" },
    vocabs: ["statistics"],
  },
  {
    name: "Units",
    pack: { id: "qty", title: "Quantities" },
    words: [
      ['qty""', "Write a number with its unit", [], 'qty"2[km]" qty"300[m]" +', 'qty"_"'],
      [
        "qty:make",
        "Give a number a unit",
        ["a number", "the unit"],
        '2 "km" qty:make',
        '"_" qty:make',
      ],
      [
        "qty:convert",
        "Change to another unit",
        ["a quantity", "the unit"],
        'qty"1[mi]" "km" qty:convert',
        '"_" qty:convert',
      ],
      ["qty:base", "In m, kg, s, A, K, mol and cd", ["a quantity"], 'qty"1[km/h]" qty:base'],
      ["qty:value", "The number without the unit", ["a quantity"], 'qty"2[km]" qty:value'],
      ["qty:unit", "The unit alone", ["a quantity"], 'qty"2[km]" qty:unit'],
    ],
    vocabs: ["quantity", "hms"],
  },
  {
    name: "Physical constants",
    pack: { id: "constants", title: "Constants" },
    vocabs: ["constants"],
  },
  {
    name: "Finance",
    pack: { id: "finance", title: "Finance" },
    vocabs: ["finance"],
  },
  { name: "Dates and times", vocabs: ["datetime", "clock"] },
  {
    name: "Number theory",
    pack: { id: "numtheory", title: "Number theory" },
    words: [
      ["gcd", "Greatest common divisor", WHOLES, "12 18 gcd"],
      [
        "powmod",
        "A power, and what is left of it",
        ["a whole number", "the power", "the divisor"],
        "3 200 13 powmod",
      ],
      ["invmod", "The inverse for a divisor", ["a whole number", "the divisor"], "3 11 invmod"],
    ],
    vocabs: ["numtheory"],
  },
  {
    name: "Bits and number bases",
    words: [
      ["band", "And, bit by bit", WHOLES, "12 10 band"],
      ["bor", "Or, bit by bit", WHOLES, "12 10 bor"],
      ["bxor", "Exclusive or, bit by bit", WHOLES, "12 10 bxor"],
      ["bnot", "Not, bit by bit", ["a whole number"], "12 bnot"],
      ["shl", "Shift left", ["a whole number", "how many bits"], "1 8 shl"],
      ["shr", "Shift right", ["a whole number", "how many bits"], "256 4 shr"],
      ["rotl", "Rotate left", ["a whole number", "how many bits", "the word size"], "129 1 8 rotl"],
      [
        "rotr",
        "Rotate right",
        ["a whole number", "how many bits", "the word size"],
        "129 1 8 rotr",
      ],
      [
        "int>str-radix",
        "Write in another base",
        ["a whole number", "the base"],
        "255 16 int>str-radix",
      ],
      ["str>int-radix", "Read from another base", ["text", "the base"], '"ff" 16 str>int-radix'],
    ],
  },
  {
    name: "Compare and logic",
    words: [
      ["=", "Equal", ["a value", "a value"], "3 3 ="],
      ["<>", "Not equal", ["a value", "a value"], "3 4 <>"],
      ["<", "The second is less than the top", TWO, "3 4 <"],
      [">", "The second is greater than the top", TWO, "3 4 >"],
      ["<=", "Less or equal", TWO, "3 4 <="],
      [">=", "Greater or equal", TWO, "3 4 >="],
      [
        "between?",
        "Within two whole numbers",
        ["a whole number", "the lowest", "the highest"],
        "5 1 10 between?",
      ],
      ["and", "Both are true", ["true or false", "true or false"], "true false and"],
      ["or", "One or both are true", ["true or false", "true or false"], "true false or"],
      ["not", "The opposite", ["true or false"], "true not"],
    ],
  },
  {
    name: "Lists",
    words: [
      ["{ }", "Write a list", [], "{ 3 1 2 }", "{ _ }"],
      ["range", "Whole numbers in a row", ["the first", "the one after the last"], "1 6 range"],
      ["len", "How many elements", ["a list or text"], "{ 3 1 2 } len"],
      ["sum", "Add up whole numbers", ["a list"], "{ 3 1 2 } sum"],
      ["sort", "From small to large", ["a list"], "{ 3 1 2 } sort"],
      ["rev", "Turn around", ["a list or text"], "{ 3 1 2 } rev"],
      ["nth", "One element", ["a list or text", "its place, from 0"], "{ 3 1 2 } 0 nth"],
      ["first", "The first element", ["a list or text"], "{ 3 1 2 } first"],
      ["last", "The last element", ["a list or text"], "{ 3 1 2 } last"],
      ["append", "Add one at the end", ["a list", "a value"], "{ 1 2 } 3 append"],
      ["cat", "Join two lists or two texts", ["a list or text", "another"], "{ 1 2 } { 3 } cat"],
      ["contains?", "Whether a value is in it", ["a list", "a value"], "{ 1 2 } 2 contains?"],
      ["zip", "Pair up two lists", ["a list", "a list"], "{ 1 2 } { 3 4 } zip"],
      [
        "map",
        "Do something to every element",
        ["a list", "what to do"],
        "{ 1 2 3 } [ dup * ] map",
        "[ _ ] map",
      ],
      [
        "filter",
        "Keep the elements that pass a test",
        ["a list", "the test"],
        "{ 1 2 3 } [ 1 > ] filter",
        "[ _ ] filter",
      ],
      [
        "reduce",
        "Combine all elements",
        ["a list", "the start", "how to combine"],
        "{ 1 2 3 } 1 [ * ] reduce",
        "[ _ ] reduce",
      ],
    ],
  },
  {
    name: "Text",
    words: [
      ["cat", "Join two texts", ["text", "text"], '"ab" "cd" cat'],
      ["len", "How many characters", ["text"], '"hello" len'],
      ["upper", "Capitals", ["text"], '"hello" upper'],
      ["lower", "Small letters", ["text"], '"HELLO" lower'],
      [
        "slice",
        "A part",
        ["text", "from, counted from 0", "up to, not included"],
        '"hello" 1 3 slice',
      ],
      [
        "index-of",
        "Where a part begins, or -1",
        ["text", "the part"],
        '"hello" "l" index-of',
        '"_" index-of',
      ],
      ["split", "Cut into a list", ["text", "where to cut"], '"a,b" "," split', '"_" split'],
      [
        "join",
        "Put a list of texts together",
        ["a list", "what goes between"],
        '{ "a" "b" } "," join',
        '"_" join',
      ],
      ["int>str", "A whole number as text", ["a whole number"], "42 int>str"],
      ["str>int", "Text as a whole number", ["text"], '"42" str>int'],
      ["str>num", "Text as a decimal", ["text"], '"2.5" str>num'],
    ],
  },
  {
    name: "Programs",
    words: [
      [
        ":",
        "Define a word of your own",
        [],
        ": sq ( n:number -- number ) n n * ; 5 sq",
        ": _ ( n:number -- number )  ;",
      ],
      [
        "if",
        "Do one thing or another",
        ["true or false", "if true", "if false"],
        '5 3 > [ "yes" ] [ "no" ] if',
        "[ _ ] [  ] if",
      ],
      [
        "when",
        "Do something only if true",
        ["true or false", "what to do"],
        "5 true [ 1 + ] when",
        "[ _ ] when",
      ],
      ["times", "Repeat", ["how many times", "what to do"], "1 5 [ 2 * ] times", "[ _ ] times"],
      [
        "each",
        "Do something with every element",
        ["a list", "what to do"],
        "0 { 1 2 3 } [ + ] each",
        "[ _ ] each",
      ],
      [
        "while",
        "Repeat while a test holds",
        ["the test", "what to do"],
        "1 [ dup 100 < ] [ 2 * ] while",
        "[ _ ] [  ] while",
      ],
      [
        "try",
        "Go on after an error",
        ["what to do", "what to do with the error"],
        "[ 1 0 / ] [ drop 0 ] try",
        "[ _ ] [ drop  ] try",
      ],
      [
        "ask",
        "Ask for values with a form",
        ["the heading and the fields"],
        '"Tip bill:num rate:num=15" ask',
        '"_" ask',
      ],
      ["message", "Show a message and wait", ["text"], '"Done" message', '"_" message'],
      [
        "label",
        "Say what a value is",
        ["a value", "what it is"],
        '12.5 "speed" label',
        '"_" label',
      ],
      ["unlabel", "Take the label off", ["a value"], '12.5 "speed" label unlabel'],
      ["null", "No value", [], "null"],
      ["null?", "Whether there is no value", ["a value"], "null null?"],
    ],
  },
];

type Param = CatalogueOp["params"][number];

/** What a value of a type is called on the page, or "" for any value. */
function typeNote(type: string, kind?: string): string {
  switch (type) {
    case "any":
      return "";
    case "str":
    case "bytes":
    case "regex":
    case "charset":
      return "text in quotes";
    case "int":
      return "a whole number";
    case "num":
    case "number":
      return "a number";
    case "bool":
      return "true or false";
    case "ext":
      return `${kind} value, or its text in quotes`;
    default:
      return type;
  }
}

/** A default as the setting of a step holds it; an `ext` one is its text. */
const settingOf = (p: Param): ParamValue | undefined => p.default as ParamValue | undefined;

function needOf(p: Param): Need {
  const d = settingOf(p);
  const shown = typeof d === "object" ? (d as { value: string }).value : d;
  const notes = [
    p.doc?.replace(/\.$/, "") ?? "",
    p.type === "choice" ? (p.options ?? []).slice(0, 12).join(", ") : typeNote(p.type, p.kind),
    shown === undefined || shown === "" ? "" : `filled in as ${String(shown)}`,
  ];
  return { name: p.name, note: notes.filter((n) => n !== "").join("; ") };
}

/** A value that is not given yet, with the place for it. */
const blank = (type: string): string =>
  ["str", "bytes", "regex", "charset", "choice", "key", "toggle", "ext"].includes(type)
    ? '"_"'
    : "_";

/** Settings that a word asks for while it runs are not on the stack. */
const onStack = (p: Param): boolean => !("asked" in p);

/**
 * An operation of the catalogue. It takes all its settings from the stack, so the defaults are written out; the cursor
 * stands at the first one that has none.
 */
export function itemOfOp(op: CatalogueOp): MenuItem {
  const params = op.params.filter(onStack);
  const pieces = params.map((p) => {
    const d = settingOf(p);
    return d === undefined
      ? { text: blank(p.type), open: true }
      : { text: paramLiteral(p, d), open: false };
  });
  const first = pieces.findIndex((p) => p.open);
  const write = (list: typeof pieces): string =>
    list.map((p) => `${p.open ? p.text.replace("_", "") : p.text} `).join("");
  const [left = "", right = ""] = first < 0 ? [] : (pieces[first]?.text ?? "").split("_");
  const doc = op.doc ?? "";
  const says = /^.+?(?<!\b[a-z]\.[a-z])\.(?= )/.exec(doc)?.[0] ?? doc;
  const more = doc.slice(says.length).trim();
  return {
    word: op.qname,
    says,
    ...(more === "" ? {} : { more }),
    needs: [{ name: "input", note: typeNote(op.input, op.inputKind) }, ...params.map(needOf)],
    insert:
      first < 0
        ? [`${write(pieces)}${op.qname}`, ""]
        : [
            `${write(pieces.slice(0, first))}${left}`,
            `${right} ${write(pieces.slice(first + 1))}${op.qname}`,
          ],
    example: "",
    data: blank(op.input),
  };
}

function itemOfWritten([word, says, needs, example, insert = word]: Written): MenuItem {
  const [before = "", after = ""] = insert.split("_");
  const given = insert.match(/"[^"]*"|\[[^\]]*\]|\b\d+\b/g)?.length ?? 0;
  return {
    word,
    says,
    needs: needs.map((name) => ({ name, note: "" })),
    insert: [before, after],
    example,
    ...(needs.length > given ? { data: "_" } : {}),
  };
}

/**
 * The subjects of a session: those above, then a subject for each category of the catalogue that none of them has.
 * `vocabs` are the vocabularies of the session; a word of another one is left out.
 */
export function subjectsOf(
  catalogue: Catalogue,
  vocabs: readonly string[],
  packs: readonly string[],
): readonly Subject[] {
  const ops = new Map(catalogue.ops.map((op) => [op.qname, op]));
  const listed = new Set(LEFT_OUT);
  const here = (word: string): boolean => {
    const vocab = /^([a-z][\w-]*):./.exec(word)?.[1];
    return vocab === undefined || vocabs.includes(vocab);
  };
  const subjects: Subject[] = SUBJECTS.map((subject) => {
    const { name, pack, words = [], vocabs: whole = [] } = subject;
    if (pack !== undefined && !packs.includes(pack.id)) return { name, items: [], off: pack };
    const items: MenuItem[] = [];
    for (const word of words) {
      if (typeof word !== "string") {
        if (here(word[0])) items.push(itemOfWritten(word));
        continue;
      }
      const op = ops.get(word);
      if (op === undefined) continue;
      listed.add(word);
      items.push(itemOfOp(op));
    }
    for (const op of catalogue.ops) {
      if (!whole.includes(op.vocab) || LEFT_OUT.has(op.qname)) continue;
      if (items.some((i) => i.word === op.qname)) continue;
      listed.add(op.qname);
      items.push(itemOfOp(op));
    }
    return { name, items };
  });
  const rest = new Map<string, MenuItem[]>();
  for (const op of catalogue.ops) {
    if (listed.has(op.qname)) continue;
    const name = op.vocab === "user" ? "My words" : (op.category ?? "Other");
    rest.set(name, [...(rest.get(name) ?? []), itemOfOp(op)]);
  }
  const mine = rest.get("My words");
  rest.delete("My words");
  const others = [...rest].map(([name, items]) => ({ name, items }));
  others.sort((a, b) => (a.name < b.name ? -1 : 1));
  return [
    ...(mine === undefined ? [] : [{ name: "My words", items: mine }]),
    ...subjects,
    ...others,
  ];
}

/** The items whose word or text holds every word of the search, those whose own name begins with it first. */
export function findItems(subjects: readonly Subject[], search: string): readonly MenuItem[] {
  const words = search.trim().toLowerCase().split(/\s+/);
  const found = new Map<string, { readonly item: MenuItem; readonly rank: number }>();
  for (const subject of subjects) {
    for (const item of subject.items) {
      const word = item.word.toLowerCase();
      const names = `${word} ${subject.name.toLowerCase()}`;
      const text = `${names} ${item.says.toLowerCase()} ${item.more?.toLowerCase() ?? ""}`;
      const key = `${item.word} ${item.says}`;
      if (found.has(key) || !words.every((w) => text.includes(w))) continue;
      const own = word.slice(word.indexOf(":") + 1);
      const starts = words.some((w) => own.startsWith(w) || word.startsWith(w));
      const rank = starts ? 0 : words.every((w) => names.includes(w)) ? 1 : 2;
      found.set(key, { item, rank });
    }
  }
  return [...found.values()].sort((a, b) => a.rank - b.rank).map(({ item }) => item);
}

/** The place after the quoted text that `at` is in, or `at` when it is in none. */
function outOfQuotes(line: string, at: number): number {
  for (const text of line.matchAll(/"(?:[^"\\]|\\.)*(?:"|$)/g)) {
    const end = text.index + text[0].length;
    if (text.index < at && at < end) return end;
  }
  return at;
}

/**
 * The line with the item put in at the selection, apart from what stands there, and where the cursor goes: to the first
 * blank, or in front of the item when it has nothing to work on (`empty` says that the stack is empty). A place inside a
 * quoted text moves behind it.
 */
export function insertItem(
  line: string,
  from: number,
  to: number,
  { insert, data }: MenuItem,
  empty = false,
): { readonly line: string; readonly cursor: number } {
  const start = outOfQuotes(line, from);
  const left = line.slice(0, start);
  const right = line.slice(Math.max(start, outOfQuotes(line, to)));
  let [before, after] = insert;
  if (empty && data !== undefined && left.trim() === "") {
    const [open = "", close = ""] = data.split("_");
    [before, after] = [open, `${close} ${before}${after}`];
  }
  const head = `${left}${left === "" || /\s$/.test(left) ? "" : " "}${before}`;
  const end = `${after}${right === "" || /^\s/.test(right) ? "" : " "}${right}`;
  return { line: head + end, cursor: head.length };
}
