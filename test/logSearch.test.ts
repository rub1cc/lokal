import { describe, expect, it } from "vitest";
import { findMatches, splitLine } from "../src/renderer/src/logSearch";

const lines = [
  "GET /api/provider 500",
  "PROVIDER_MAPPING: ApiError: Failed to fetch from backend API",
  "nothing here",
  "status: 500, statusText: 'Internal Server Error'",
];

describe("findMatches", () => {
  it("finds every occurrence, ignoring case by default, in reading order", () => {
    expect(findMatches(lines, "api", false)).toEqual([
      { line: 0, start: 5, end: 8 },
      { line: 1, start: 18, end: 21 },
      { line: 1, start: 57, end: 60 },
    ]);
  });

  it("respects case when asked", () => {
    expect(findMatches(lines, "API", true)).toEqual([{ line: 1, start: 57, end: 60 }]);
  });

  it("returns nothing for an empty query", () => {
    expect(findMatches(lines, "", false)).toEqual([]);
  });

  it("does not count overlapping occurrences twice", () => {
    expect(findMatches(["aaaa"], "aa", false)).toHaveLength(2);
  });
});

describe("splitLine", () => {
  it("cuts a line into text and numbered matches", () => {
    const matches = findMatches(lines, "500", false);
    expect(splitLine(lines[3], matches, 1)).toEqual([
      { text: "status: " },
      { text: "500", match: 1 },
      { text: ", statusText: 'Internal Server Error'" },
    ]);
  });

  it("handles several matches on one line, including at the edges", () => {
    const text = "error: error";
    const matches = findMatches([text], "error", false);
    expect(splitLine(text, matches, 0)).toEqual([
      { text: "error", match: 0 },
      { text: ": " },
      { text: "error", match: 1 },
    ]);
  });
});
