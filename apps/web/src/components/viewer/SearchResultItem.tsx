import type { SearchHit } from '@tunareader/shared';

interface Props {
  item: SearchHit;
  onJump: () => void;
}

export function SearchResultItem({ item, onJump }: Props) {
  return (
    <button
      type="button"
      onClick={onJump}
      className="w-full text-left p-3 rounded border hover:bg-accent"
    >
      <div className="flex items-center justify-between text-xs text-muted-foreground mb-1">
        <span className="truncate">{item.sectionPath || '(섹션 없음)'}</span>
        <span>
          p.{item.pageStart}
          {item.pageEnd !== item.pageStart ? `–${item.pageEnd}` : ''}
        </span>
      </div>
      <div className="text-sm line-clamp-3">{item.textPreview}</div>
    </button>
  );
}
