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
import { describe, expect, it } from "vitest";
import {
  ROOT_PATH,
  TABLE_ROW_KEY,
  fitsPathLimit,
  indexPath,
  keyPath,
  registerBase,
  tableCellPath,
  tableRowPath,
} from "./value-path.js";

describe("keyPath / indexPath", () => {
  it("writes names with a dot, from the root on", () => {
    expect(keyPath(ROOT_PATH, "plaintext")).toBe("$.plaintext");
    expect(keyPath(indexPath(keyPath(ROOT_PATH, "items"), 0), "name")).toBe("$.items[0].name");
    expect(keyPath(ROOT_PATH, "_a-b9")).toBe("$._a-b9");
  });
  it("writes other keys as JSON strings", () => {
    expect(keyPath(ROOT_PATH, "odd key")).toBe('$["odd key"]');
    expect(keyPath(ROOT_PATH, "")).toBe('$[""]');
    expect(keyPath(ROOT_PATH, 'say "hi"')).toBe('$["say \\"hi\\""]');
    expect(keyPath(ROOT_PATH, "a\\b")).toBe('$["a\\\\b"]');
    expect(keyPath(ROOT_PATH, "a.b")).toBe('$["a.b"]');
    expect(keyPath(ROOT_PATH, "line\nbreak")).toBe('$["line\\nbreak"]');
    expect(keyPath(ROOT_PATH, "clé")).toBe('$["clé"]');
    expect(keyPath(ROOT_PATH, "日本")).toBe('$["日本"]');
  });
  it("keeps keys that look like numbers or start badly as strings, never as indexes", () => {
    expect(keyPath(ROOT_PATH, "0")).toBe('$["0"]');
    expect(keyPath(ROOT_PATH, "12")).toBe('$["12"]');
    expect(keyPath(ROOT_PATH, "-1")).toBe('$["-1"]');
    expect(keyPath(ROOT_PATH, "1a")).toBe('$["1a"]');
    expect(keyPath(ROOT_PATH, "-a")).toBe('$["-a"]');
    expect(indexPath(ROOT_PATH, 3)).toBe("$[3]");
  });
});

describe("fitsPathLimit", () => {
  it("counts code points", () => {
    expect(fitsPathLimit("$." + "a".repeat(4094))).toBe(true);
    expect(fitsPathLimit("$." + "a".repeat(4095))).toBe(false);
    expect(fitsPathLimit("😀".repeat(4096))).toBe(true);
  });
});

describe("registerBase", () => {
  const rule = /^[a-z][a-z0-9-]{0,31}$/;
  it("derives a name from the last key", () => {
    expect(registerBase("plaintext")).toBe("plaintext");
    expect(registerBase("Key_Length")).toBe("key-length");
    expect(registerBase("odd key!")).toBe("odd-key");
    expect(registerBase("clé")).toBe("cle");
  });
  it("falls back to value", () => {
    for (const k of [null, "", "0", "-1", "日本", "---", "42abc-"]) {
      const b = registerBase(k);
      expect(b).toMatch(rule);
    }
    expect(registerBase(null)).toBe("value");
    expect(registerBase("")).toBe("value");
    expect(registerBase("日本")).toBe("value");
    expect(registerBase("42abc-")).toBe("abc");
  });
  it("is at most 32 characters and has no trailing dash", () => {
    const b = registerBase("a".repeat(31) + "-b");
    expect(b).toMatch(rule);
    expect(b.length).toBeLessThanOrEqual(32);
  });
});

describe("tableRowPath / tableCellPath", () => {
  it("writes a row as an index and a cell as a key of the row", () => {
    expect(tableRowPath(0)).toBe("$[0]");
    expect(tableRowPath(12)).toBe("$[12]");
    expect(tableCellPath(2, "name")).toBe("$[2].name");
    expect(tableCellPath(0, "_id-1")).toBe("$[0]._id-1");
  });
  it("writes odd column names as JSON strings", () => {
    expect(tableCellPath(1, "first name")).toBe('$[1]["first name"]');
    expect(tableCellPath(1, "")).toBe('$[1][""]');
    expect(tableCellPath(1, 'say "hi"')).toBe('$[1]["say \\"hi\\""]');
    expect(tableCellPath(1, "a.b")).toBe('$[1]["a.b"]');
    expect(tableCellPath(3, "prénom")).toBe('$[3]["prénom"]');
    expect(tableCellPath(3, "名前")).toBe('$[3]["名前"]');
    expect(tableCellPath(3, "😀")).toBe('$[3]["😀"]');
  });
  it("keeps numeric-looking column names as strings, never as indexes", () => {
    expect(tableCellPath(0, "0")).toBe('$[0]["0"]');
    expect(tableCellPath(0, "2024")).toBe('$[0]["2024"]');
    expect(tableCellPath(0, "-1")).toBe('$[0]["-1"]');
    expect(tableCellPath(0, "1e3")).toBe('$[0]["1e3"]');
  });
  it("gives register names by the same rule", () => {
    expect(registerBase(TABLE_ROW_KEY)).toBe("row");
    expect(registerBase("First Name")).toBe("first-name");
    expect(registerBase("2024")).toBe("value");
  });
});
