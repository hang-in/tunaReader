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

// 원문 기준 start/end 범위를 반환 — trim 없이 raw 오프셋 그대로 유지
function charSplit(text: string, maxChars: number): { start: number; end: number }[] {
  const max = Math.max(maxChars, 1);
  if (!text.trim()) return [];
  if (text.length <= max) return [{ start: 0, end: text.length }];
  const result: { start: number; end: number }[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + max, text.length);
    if (end < text.length) {
      const lastSpace = text.lastIndexOf(' ', end);
      if (lastSpace > start) end = lastSpace;
    }
    if (text.slice(start, end).trim()) result.push({ start, end });
    start = end;
  }
  return result;
}

// 섹션을 target 토큰 수 기준으로 청크 분할 (원문 연속 슬라이스 + 슬라이딩 윈도우 오버랩)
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
  // batchStart/batchEnd: section.text 기준 오프셋 — text = section.text.slice(start, end) 불변식 유지
  let batchStart = 0;
  let batchEnd = 0;
  let batchTc = 0;
  let localOffset = 0;

  // 이전 청크 끝에서 overlapTokens * 4자 앞으로 돌아간 section.text 오프셋
  const computeOverlapStart = (): number => {
    if (!opts.overlapTokens || chunks.length === 0) return batchEnd;
    const prev = chunks[chunks.length - 1];
    const approxChars = opts.overlapTokens * 4;
    const prevEndInSection = prev.mdOffsetEnd - section.start;
    return Math.max(prev.mdOffsetStart - section.start, prevEndInSection - approxChars);
  };

  // section.text.slice(start, end)를 한 청크로 push — text === markdown.slice(absStart, absEnd) 보장
  const pushChunkSlice = async (start: number, end: number) => {
    const text = section.text.slice(start, end);
    if (!text.trim()) return;
    const tc = await opts.tokenize(text);
    const absStart = section.start + start;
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
    const paraStart = localOffset;
    const paraEnd = localOffset + para.length;
    const candidateTc = await opts.tokenize(section.text.slice(batchStart, paraEnd));

    if (candidateTc > opts.targetTokens && batchTc > 0) {
      // 현재 배치가 꽉 참 → push 후 오버랩 구간부터 새 배치 시작
      await pushChunkSlice(batchStart, batchEnd);
      batchStart = computeOverlapStart();
      batchEnd = paraEnd;
      batchTc = await opts.tokenize(section.text.slice(batchStart, batchEnd));
    } else if (candidateTc > opts.targetTokens) {
      // 단일 문단이 너무 큼 → 문자 기반 분할
      const paraTokens = await opts.tokenize(para);
      const charsPerToken = para.length / Math.max(paraTokens, 1);
      const maxChars = Math.floor(opts.targetTokens * charsPerToken);
      for (const r of charSplit(para, maxChars)) {
        // 첫 청크가 아니면 이전 청크 끝에서 오버랩 구간까지 소급 — 원문 연속 슬라이스
        const chunkStart =
          chunks.length > 0 && opts.overlapTokens > 0
            ? computeOverlapStart()
            : paraStart + r.start;
        await pushChunkSlice(chunkStart, paraStart + r.end);
      }
      batchStart = paraEnd + 2;
      batchEnd = paraEnd + 2;
      batchTc = 0;
    } else {
      batchEnd = paraEnd;
      batchTc = candidateTc;
    }

    localOffset += para.length + 2;
  }

  await pushChunkSlice(batchStart, batchEnd);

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
