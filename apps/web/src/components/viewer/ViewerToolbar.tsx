import { useEffect } from 'react';
import { useSearchStore } from '@/stores/search-store';

const ZOOM_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

interface Props {
  page: number;
  setPage: (page: number) => void;
  numPages: number;
  zoom: number;
  setZoom: (zoom: number) => void;
}

export function ViewerToolbar({ page, setPage, numPages, zoom, setZoom }: Props) {
  const toggleSearch = useSearchStore((s) => s.toggle);
  const canPrev = page > 1;
  const canNext = page < numPages;

  function goToPage(n: number) {
    const clamped = Math.max(1, Math.min(numPages || 1, n));
    setPage(clamped);
  }

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); goToPage(page - 1); }
      if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); goToPage(page + 1); }
      if (e.key === '+' || e.key === '=') {
        const idx = ZOOM_PRESETS.findIndex((z) => z >= zoom);
        if (idx < ZOOM_PRESETS.length - 1) setZoom(ZOOM_PRESETS[idx + 1]);
      }
      if (e.key === '-') {
        const zooms = [...ZOOM_PRESETS];
        const idx = zooms.reduce((best, z, i) => (z <= zoom ? i : best), -1);
        if (idx > 0) setZoom(ZOOM_PRESETS[idx - 1]);
      }
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [page, zoom, numPages]);

  return (
    <div className="flex items-center gap-2 border-b px-4 py-2 bg-background shrink-0">
      <button
        type="button"
        onClick={() => goToPage(page - 1)}
        disabled={!canPrev}
        className="px-2 py-1 text-sm rounded border disabled:opacity-40 hover:bg-muted"
      >
        ←
      </button>

      <div className="flex items-center gap-1 text-sm">
        <input
          type="number"
          min={1}
          max={numPages || 1}
          value={page}
          onChange={(e) => goToPage(parseInt(e.target.value, 10))}
          className="w-12 border rounded px-1 py-0.5 text-center text-sm"
        />
        <span className="text-muted-foreground">/ {numPages || '—'}</span>
      </div>

      <button
        type="button"
        onClick={() => goToPage(page + 1)}
        disabled={!canNext}
        className="px-2 py-1 text-sm rounded border disabled:opacity-40 hover:bg-muted"
      >
        →
      </button>

      <div className="ml-4 flex items-center gap-1 text-sm">
        <span className="text-muted-foreground text-xs">줌</span>
        <select
          value={zoom}
          onChange={(e) => setZoom(Number(e.target.value))}
          className="border rounded px-1 py-0.5 text-sm"
        >
          {ZOOM_PRESETS.map((z) => (
            <option key={z} value={z}>
              {Math.round(z * 100)}%
            </option>
          ))}
        </select>
      </div>

      <div className="ml-auto">
        <button
          type="button"
          aria-label="검색 패널"
          onClick={toggleSearch}
          className="px-2 py-1 text-sm rounded border hover:bg-muted"
          title="검색 패널 열기/닫기"
        >
          🔍
        </button>
      </div>
    </div>
  );
}
