import { useMemo } from 'react';
import { useParseStatus } from '@/hooks/use-parse-status';
import { useMarkdown } from '@/hooks/use-markdown';
import { useBlocks } from '@/hooks/use-blocks';
import { parseToc } from '@/lib/md-toc';
import { cn } from '@/lib/utils';

interface Props {
  id: string;
  currentPage: number;
  onJump: (page: number) => void;
}

export function TocSidebar({ id, currentPage, onJump }: Props) {
  const { data: status } = useParseStatus(id);
  const { data: md } = useMarkdown(id);
  const { data: blocks = [] } = useBlocks(id, 'heading');

  const entries = useMemo(() => {
    if (!md || blocks.length === 0) return [];
    const toc = parseToc(md);
    const headings = blocks
      .filter((b) => b.blockType === 'heading')
      .sort((a, b) => a.mdOffsetStart - b.mdOffsetStart);
    return toc.map((t, i) => ({ ...t, page: headings[i]?.page ?? 1 }));
  }, [md, blocks]);

  if (status?.documentStatus !== 'parsed') {
    return (
      <aside className="w-60 border-r shrink-0 p-4 text-sm text-muted-foreground">
        파싱 완료 후 목차가 표시됩니다.
      </aside>
    );
  }

  if (entries.length === 0) {
    return (
      <aside className="w-60 border-r shrink-0 p-4 text-sm text-muted-foreground">
        목차가 없습니다.
      </aside>
    );
  }

  return (
    <aside className="w-60 border-r shrink-0 overflow-y-auto">
      <ol className="p-2 space-y-0.5 text-sm">
        {entries.map((e, i) => (
          <li key={i} style={{ paddingLeft: (e.level - 1) * 12 }}>
            <button
              type="button"
              onClick={() => onJump(e.page)}
              className={cn(
                'w-full text-left hover:bg-accent px-2 py-1 rounded text-xs truncate',
                currentPage === e.page && 'bg-accent font-medium',
              )}
            >
              {e.text}
            </button>
          </li>
        ))}
      </ol>
    </aside>
  );
}
