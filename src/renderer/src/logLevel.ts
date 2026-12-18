export type LogLevel = "trace" | "debug" | "info" | "warn" | "error";

/** A level found in a log line, and where its tag sits so it can be styled. */
export interface LevelTag {
  level: LogLevel;
  start: number;
  end: number;
}

const NAMES: Record<string, LogLevel> = {
  trace: "trace",
  verbose: "trace",
  debug: "debug",
  dbg: "debug",
  info: "info",
  notice: "info",
  warn: "warn",
  warning: "warn",
  error: "error",
  err: "error",
  fatal: "error",
  critical: "error",
  crit: "error",
  panic: "error",
};
const WORDS = Object.keys(NAMES).join("|");

// Only look near the start: a level later in a line is usually part of the message.
const HEAD = 64;
// [DEBUG]  (WARN)  <error>  in any case, anywhere in the head of the line.
const BRACKETED = new RegExp(`[\\[(<](${WORDS})[\\])>]`, "i");
// DEBUG something / ERROR: something / 12:00:01 INFO something: upper case, at the start or after a timestamp.
const BARE_UPPER = new RegExp(`^(\\s*(?:\\[?[\\d:.,TZ/+\\-]+\\]?\\s+){0,2})(${WORDS.toUpperCase()})(?=[\\s:|\\-]|$)`);
// debug: something / warn  - something: lower case needs a colon or dash so prose isn't caught.
const BARE_LOWER = new RegExp(`^(\\s*)(${WORDS})(?=\\s*[:\\-]\\s)`);

export function detectLevel(text: string): LevelTag | undefined {
  const head = text.slice(0, HEAD);
  const bracketed = BRACKETED.exec(head);
  if (bracketed) {
    return { level: NAMES[bracketed[1].toLowerCase()], start: bracketed.index, end: bracketed.index + bracketed[0].length };
  }
  const bare = BARE_UPPER.exec(head) ?? BARE_LOWER.exec(head);
  if (bare) {
    const start = bare[1].length;
    return { level: NAMES[bare[2].toLowerCase()], start, end: start + bare[2].length };
  }
  return undefined;
}
