import { describe, expect, it } from "vitest";
import { detectLevel } from "../src/renderer/src/logLevel";

const level = (text: string) => detectLevel(text)?.level;

describe("detectLevel", () => {
  it("reads bracketed tags in any case", () => {
    expect(detectLevel("[DEBUG] patient-detail source=param invalidate=0")).toEqual({ level: "debug", start: 0, end: 7 });
    expect(level("[info] server ready")).toBe("info");
    expect(level("(WARN) slow query")).toBe("warn");
    expect(level("<error> boom")).toBe("error");
  });

  it("reads tags after a timestamp or logger name", () => {
    expect(level("[12:00:01.123] DEBUG (4821): cache miss")).toBe("debug");
    expect(level("2026-12-18 14:53:30,120 WARNING urllib3 retrying")).toBe("warn");
    expect(level("2026-12-18T14:53:30Z ERROR failed to connect")).toBe("error");
    expect(level("app [TRACE] entering handler")).toBe("trace");
  });

  it("reads bare upper-case levels at the start", () => {
    expect(detectLevel("INFO: Uvicorn running on http://127.0.0.1:8000")).toEqual({ level: "info", start: 0, end: 4 });
    expect(level("ERROR in ./src/App.tsx")).toBe("error");
    expect(level("FATAL | out of memory")).toBe("error");
    expect(level("  WARN  deprecated option")).toBe("warn");
  });

  it("reads lower-case levels only with a colon or dash", () => {
    expect(level("warn  - Fast Refresh had to perform a full reload")).toBe("warn");
    expect(level("debug: socket opened")).toBe("debug");
    expect(level("error something went wrong")).toBeUndefined();
  });

  it("leaves ordinary lines alone", () => {
    expect(level("PROVIDER_MAPPING: ApiError: Failed to fetch from backend API")).toBeUndefined();
    expect(level("  statusText: 'Internal Server Error',")).toBeUndefined();
    expect(level("GET /api/products 200 4ms")).toBeUndefined();
    expect(level("INFORMATION_SCHEMA loaded")).toBeUndefined();
    expect(level("There was an error reading the file")).toBeUndefined();
  });

  it("ignores levels far into the line", () => {
    expect(level(`${"x".repeat(80)} [DEBUG] late`)).toBeUndefined();
  });
});
