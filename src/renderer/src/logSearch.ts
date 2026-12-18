/** One occurrence of the search text: which line, and where in it. */
export interface LogMatch {
  line: number;
  start: number;
  end: number;
}

/** Every occurrence of `query` in `lines`, in reading order. Empty query → no matches. */
export function findMatches(lines: readonly string[], query: string, caseSensitive: boolean): LogMatch[] {
  if (!query) return [];
  const needle = caseSensitive ? query : query.toLowerCase();
  const matches: LogMatch[] = [];
  lines.forEach((text, line) => {
    const hay = caseSensitive ? text : text.toLowerCase();
    let from = 0;
    for (;;) {
      const start = hay.indexOf(needle, from);
      if (start === -1) break;
      matches.push({ line, start, end: start + needle.length });
      from = start + needle.length;
    }
  });
  return matches;
}

/** A line cut into plain text and matched parts; `match` is the index into the full match list. */
export type Segment = { text: string; match?: number };

export function splitLine(text: string, matches: readonly LogMatch[], first: number): Segment[] {
  const segments: Segment[] = [];
  let at = 0;
  for (let i = first; i < matches.length && matches[i].line === matches[first]?.line; i++) {
    const m = matches[i];
    if (m.start > at) segments.push({ text: text.slice(at, m.start) });
    segments.push({ text: text.slice(m.start, m.end), match: i });
    at = m.end;
  }
  if (at < text.length) segments.push({ text: text.slice(at) });
  return segments;
}
