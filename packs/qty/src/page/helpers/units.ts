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

/*
 * The units that the completion of a `qty` parameter offers: common units and prefixed units of the base library. The page
 * imports no kernel, so the list is written here; `test/helpers.test.ts` checks that the library reads every one. The
 * names are the standard SI and unit names (the library has none).
 */
export const UNITS: readonly (readonly [symbol: string, name: string])[] = [
  ["m", "metre"],
  ["km", "kilometre"],
  ["cm", "centimetre"],
  ["mm", "millimetre"],
  ["µm", "micrometre"],
  ["nm", "nanometre"],
  ["g", "gram"],
  ["kg", "kilogram"],
  ["mg", "milligram"],
  ["t", "tonne"],
  ["s", "second"],
  ["ms", "millisecond"],
  ["µs", "microsecond"],
  ["ns", "nanosecond"],
  ["min", "minute"],
  ["h", "hour"],
  ["d", "day"],
  ["A", "ampere"],
  ["mA", "milliampere"],
  ["K", "kelvin"],
  ["degC", "degree Celsius"],
  ["degF", "degree Fahrenheit"],
  ["mol", "mole"],
  ["cd", "candela"],
  ["Hz", "hertz"],
  ["kHz", "kilohertz"],
  ["MHz", "megahertz"],
  ["GHz", "gigahertz"],
  ["N", "newton"],
  ["kN", "kilonewton"],
  ["Pa", "pascal"],
  ["kPa", "kilopascal"],
  ["bar", "bar"],
  ["J", "joule"],
  ["kJ", "kilojoule"],
  ["W", "watt"],
  ["kW", "kilowatt"],
  ["MW", "megawatt"],
  ["Wh", "watt hour"],
  ["C", "coulomb"],
  ["V", "volt"],
  ["F", "farad"],
  ["ohm", "ohm"],
  ["T", "tesla"],
  ["H", "henry"],
  ["L", "litre"],
  ["mL", "millilitre"],
  ["ha", "hectare"],
  ["rad", "radian"],
  ["deg", "degree"],
  ["in", "inch"],
  ["ft", "foot"],
  ["mi", "mile"],
  ["lb", "pound"],
  ["mph", "mile per hour"],
  ["kn", "knot"],
  ["yd", "yard"],
  ["oz", "ounce"],
  ["gal", "US gallon"],
  ["pt", "US pint"],
];
