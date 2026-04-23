export interface TocEntry {
  level: number;
  text: string;
  offset: number;
}

/**
 * Parse headings from markdown text.
 * Skips headings inside fenced code blocks (``` ... ```).
 */
export function parseToc(md: string): TocEntry[] {
  const out: TocEntry[] = [];

  // Remove fenced code blocks before parsing headings
  const stripped = md.replace(/^```[\s\S]*?^```/gm, (match) => '\n'.repeat(match.split('\n').length - 1));

  const re = /^(#{1,6})\s+(.+?)\s*$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(stripped)) !== null) {
    out.push({ level: m[1].length, text: m[2], offset: m.index });
  }
  return out;
}
