export interface ChunkInput {
  text: string;
  sectionPath: string;
  mdOffsetStart: number;
  mdOffsetEnd: number;
  blockIds: string[];
  pageStart: number;
  pageEnd: number;
}

export interface ChunkResult extends ChunkInput {
  chunkIndex: number;
  tokenCount: number;
}

export interface BlockRef {
  id: string;
  mdOffsetStart: number;
  mdOffsetEnd: number;
  page: number;
}

export interface ChunkerOptions {
  targetTokens: number;
  overlapTokens: number;
  tokenize: (text: string) => Promise<number>;
}

// 헤딩 경계로 마크다운을 섹션으로 분할
function splitSections(markdown: string): Array<{ text: string; path: string; start: number; end: number }> {
  const lines = markdown.split('\n');
  const sections: Array<{ text: string; path: string; start: number; end: number }> = [];
  const headingStack: string[] = [];

  let currentStart = 0;
  let currentLines: string[] = [];
  let charOffset = 0;

  const flush = (endOffset: number) => {
    if (currentLines.length > 0) {
      const text = currentLines.join('\n').trim();
      if (text) {
        sections.push({
          text,
          path: headingStack.join(' > ') || 'root',
          start: currentStart,
          end: endOffset,
        });
      }
    }
    currentLines = [];
    currentStart = endOffset;
  };

  for (const line of lines) {
    const headingMatch = line.match(/^(#{1,6})\s+(.+)/);
    if (headingMatch) {
      flush(charOffset);
      const level = headingMatch[1].length;
      const title = headingMatch[2].trim();
      headingStack.splice(level - 1, headingStack.length, title);
    }
    currentLines.push(line);
    charOffset += line.length + 1; // +1 for \n
  }
  flush(charOffset);

  return sections;
}

function charSplit(text: string, maxChars: number): { part: string; offset: number }[] {
  const max = Math.max(maxChars, 1);
  if (text.length <= max) return text.trim() ? [{ part: text.trim(), offset: 0 }] : [];
  const result: { part: string; offset: number }[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + max, text.length);
    if (end < text.length) {
      const lastSpace = text.lastIndexOf(' ', end);
      if (lastSpace > start) end = lastSpace;
    }
    const part = text.slice(start, end).trim();
    if (part) result.push({ part, offset: start });
    start = end;
  }
  return result;
}

// 섹션을 target 토큰 수 기준으로 청크 분할 (문자 기반 슬라이싱 + 오버랩)
async function splitSection(
  section: { text: string; path: string; start: number; end: number },
  blocks: BlockRef[],
  opts: ChunkerOptions,
  chunkOffset: number,
): Promise<ChunkResult[]> {
  const tokenCount = await opts.tokenize(section.text);

  if (tokenCount <= opts.targetTokens) {
    return [makeChunk(section, blocks, chunkOffset, tokenCount)];
  }

  const paragraphs = section.text.split(/\n\n+/);
  const chunks: ChunkResult[] = [];
  let batch = '';
  let batchStartInSection = 0;
  let localOffset = 0;

  const getOverlapPrefix = (): string => {
    if (!opts.overlapTokens || chunks.length === 0) return '';
    const prev = chunks[chunks.length - 1].text;
    const approxChars = opts.overlapTokens * 4;
    return approxChars >= prev.length ? prev : prev.slice(prev.length - approxChars);
  };

  const pushChunk = async (text: string, startInSection: number) => {
    if (!text.trim()) return;
    const tc = await opts.tokenize(text);
    const absStart = section.start + startInSection;
    chunks.push(
      makeChunk(
        { text, path: section.path, start: absStart, end: absStart + text.length },
        blocks,
        chunkOffset + chunks.length,
        tc,
      ),
    );
  };

  for (const para of paragraphs) {
    const nextBatch = batch ? `${batch}\n\n${para}` : para;
    const tc = await opts.tokenize(nextBatch);

    if (tc > opts.targetTokens && batch) {
      await pushChunk(batch, batchStartInSection);
      const overlap = getOverlapPrefix();
      batchStartInSection = localOffset;
      batch = overlap ? `${overlap}\n\n${para}` : para;
    } else if (tc > opts.targetTokens) {
      // single paragraph too large: split by characters
      const paraTokens = await opts.tokenize(para);
      const charsPerToken = para.length / Math.max(paraTokens, 1);
      const maxChars = Math.floor(opts.targetTokens * charsPerToken);
      for (const r of charSplit(para, maxChars)) {
        const overlap = getOverlapPrefix();
        await pushChunk(overlap ? `${overlap}\n\n${r.part}` : r.part, localOffset + r.offset);
      }
      batchStartInSection = localOffset + para.length + 2;
      batch = '';
    } else {
      batch = nextBatch;
    }
    localOffset += para.length + 2;
  }
  await pushChunk(batch, batchStartInSection);

  return chunks.length > 0 ? chunks : [makeChunk(section, blocks, chunkOffset, tokenCount)];
}

function makeChunk(
  section: { text: string; path: string; start: number; end: number },
  blocks: BlockRef[],
  index: number,
  tokenCount: number,
): ChunkResult {
  const overlapping = blocks.filter(
    (b) => b.mdOffsetStart < section.end && b.mdOffsetEnd > section.start,
  );
  const blockIds = overlapping.map((b) => b.id);
  const pages = overlapping.map((b) => b.page);
  const pageStart = pages.length > 0 ? Math.min(...pages) : 1;
  const pageEnd = pages.length > 0 ? Math.max(...pages) : 1;

  return {
    text: section.text,
    sectionPath: section.path,
    mdOffsetStart: section.start,
    mdOffsetEnd: section.end,
    blockIds,
    pageStart,
    pageEnd,
    chunkIndex: index,
    tokenCount,
  };
}

export async function chunkMarkdown(
  markdown: string,
  blocks: BlockRef[],
  opts: ChunkerOptions,
): Promise<ChunkResult[]> {
  if (!markdown.trim()) return [];

  const sections = splitSections(markdown);
  const allChunks: ChunkResult[] = [];

  for (const section of sections) {
    const sectionChunks = await splitSection(section, blocks, opts, allChunks.length);
    allChunks.push(...sectionChunks);
  }

  return allChunks;
}
