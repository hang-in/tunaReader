import { describe, it, expect } from 'vitest';
import { chunkMarkdown } from '../markdown-chunker.js';
import type { BlockRef } from '../markdown-chunker.js';

// 공백 split 기반 mock tokenizer
const mockTokenize = async (text: string) => text.split(/\s+/).filter(Boolean).length;

describe('chunkMarkdown', () => {
  it('short markdown → 1 chunk', async () => {
    const md = '# Hello\n\nThis is a short text.';
    const chunks = await chunkMarkdown(md, [], { targetTokens: 100, overlapTokens: 10, tokenize: mockTokenize });
    expect(chunks.length).toBe(1);
    expect(chunks[0].chunkIndex).toBe(0);
    expect(chunks[0].sectionPath).toContain('Hello');
  });

  it('long section → multiple chunks', async () => {
    // 각 단락을 5 토큰으로 가정, target=10 → 2단락당 1청크
    const paragraphs = Array.from({ length: 6 }, (_, i) => `word${i}a word${i}b word${i}c word${i}d word${i}e`);
    const md = '# Section\n\n' + paragraphs.join('\n\n');
    const chunks = await chunkMarkdown(md, [], { targetTokens: 10, overlapTokens: 2, tokenize: mockTokenize });
    expect(chunks.length).toBeGreaterThan(1);
    chunks.forEach((c, i) => expect(c.chunkIndex).toBe(i));
  });

  it('block_ids matched by offset overlap', async () => {
    const md = '# Intro\n\nHello world';
    const blocks: BlockRef[] = [
      { id: 'b1', mdOffsetStart: 0, mdOffsetEnd: 20, page: 1 },
      { id: 'b2', mdOffsetStart: 15, mdOffsetEnd: 40, page: 2 },
    ];
    const chunks = await chunkMarkdown(md, blocks, { targetTokens: 100, overlapTokens: 10, tokenize: mockTokenize });
    expect(chunks[0].blockIds).toContain('b1');
    expect(chunks[0].pageStart).toBe(1);
  });

  it('empty markdown → empty array', async () => {
    const chunks = await chunkMarkdown('', [], { targetTokens: 100, overlapTokens: 10, tokenize: mockTokenize });
    expect(chunks).toEqual([]);
  });

  it('단일 긴 문단 분할 시 mdOffsetStart 단조 증가', async () => {
    // \n\n 없이 단어 30개 → targetTokens=5 이면 여러 chunk로 쪼개져야 함
    const longPara = Array.from({ length: 30 }, (_, i) => `word${i}`).join(' ');
    const md = `# Section\n\n${longPara}`;
    const chunks = await chunkMarkdown(md, [], { targetTokens: 5, overlapTokens: 0, tokenize: mockTokenize });
    expect(chunks.length).toBeGreaterThan(1);
    for (let i = 1; i < chunks.length; i++) {
      expect(chunks[i].mdOffsetStart).toBeGreaterThan(chunks[i - 1].mdOffsetStart);
    }
  });

  it('overlapTokens > 0 시 각 chunk.text === markdown.slice(mdOffsetStart, mdOffsetEnd)', async () => {
    const paragraphs = Array.from({ length: 8 }, (_, i) => `word${i}a word${i}b word${i}c word${i}d word${i}e`);
    const md = '# Section\n\n' + paragraphs.join('\n\n');
    const chunks = await chunkMarkdown(md, [], { targetTokens: 10, overlapTokens: 3, tokenize: mockTokenize });
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.text).toBe(md.slice(chunk.mdOffsetStart, chunk.mdOffsetEnd));
    }
  });

  it('단일 긴 문단, overlapTokens=0 시 chunk.text === markdown.slice(mdOffsetStart, mdOffsetEnd)', async () => {
    const longPara = Array.from({ length: 30 }, (_, i) => `word${i}`).join(' ');
    const md = `# Section\n\n${longPara}`;
    const chunks = await chunkMarkdown(md, [], { targetTokens: 5, overlapTokens: 0, tokenize: mockTokenize });
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.text).toBe(md.slice(chunk.mdOffsetStart, chunk.mdOffsetEnd));
    }
  });
});
