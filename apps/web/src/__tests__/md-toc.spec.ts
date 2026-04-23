import { describe, it, expect } from 'vitest';
import { parseToc } from '@/lib/md-toc';

describe('parseToc', () => {
  it('parses a single heading', () => {
    const md = '# Hello World\n\nSome text.';
    const result = parseToc(md);
    expect(result).toHaveLength(1);
    expect(result[0].level).toBe(1);
    expect(result[0].text).toBe('Hello World');
    expect(result[0].offset).toBe(0);
  });

  it('parses multiple levels in order', () => {
    const md = '# H1\n\n## H2\n\n### H3\n\nsome content';
    const result = parseToc(md);
    expect(result).toHaveLength(3);
    expect(result[0].level).toBe(1);
    expect(result[1].level).toBe(2);
    expect(result[2].level).toBe(3);
    // offsets should be in ascending order
    expect(result[0].offset).toBeLessThan(result[1].offset);
    expect(result[1].offset).toBeLessThan(result[2].offset);
  });

  it('returns empty array for markdown with no headings', () => {
    const md = 'Just some text without any headings.\n\nAnother paragraph.';
    expect(parseToc(md)).toHaveLength(0);
  });

  it('skips headings inside fenced code blocks', () => {
    const md = '# Real Heading\n\n```\n# Fake Heading inside code\n```\n\n## Another Real';
    const result = parseToc(md);
    // Should only see the real headings, not the one inside the code block
    const texts = result.map((e) => e.text);
    expect(texts).not.toContain('Fake Heading inside code');
    expect(texts).toContain('Real Heading');
    expect(texts).toContain('Another Real');
  });
});
