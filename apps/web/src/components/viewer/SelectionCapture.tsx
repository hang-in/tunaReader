import { useEffect } from 'react';
import type { PDFPageProxy } from 'pdfjs-dist';
import { domRectToPdf } from '@/lib/pdf-coords';
import { queryClient } from '@/lib/query-client';
import { toast } from '@/components/ui/use-toast';

interface Props {
  pageElement: HTMLElement | null;
  pageNumber: number;
  pdfPage: PDFPageProxy | null;
  documentId: string;
  zoom: number;
  onAfterSave?: (text: string) => void;
}

async function saveSelection(
  documentId: string,
  page: number,
  rects: { x0: number; y0: number; x1: number; y1: number }[],
  selectedText: string,
): Promise<void> {
  const res = await fetch(`/api/documents/${documentId}/selections`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ page, rects, selectedText }),
  });
  if (!res.ok) throw new Error('save_selection_failed');
}

export function SelectionCapture({ pageElement, pageNumber, pdfPage, documentId, zoom, onAfterSave }: Props) {
  useEffect(() => {
    if (!pageElement || !pdfPage) return;

    const handleMouseUp = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) return;
      const text = sel.toString().trim();
      if (!text) return;

      const viewport = pdfPage.getViewport({ scale: zoom });
      const pageRect = pageElement.getBoundingClientRect();

      const rects: { x0: number; y0: number; x1: number; y1: number }[] = [];
      for (let i = 0; i < sel.rangeCount; i++) {
        const range = sel.getRangeAt(i);
        const clientRects = Array.from(range.getClientRects());
        for (const cr of clientRects) {
          if (cr.width < 1 || cr.height < 1) continue;
          rects.push(domRectToPdf(cr, pageRect, viewport));
        }
      }

      if (rects.length === 0) return;

      sel.removeAllRanges();

      saveSelection(documentId, pageNumber, rects, text)
        .then(() => {
          void queryClient.invalidateQueries({ queryKey: ['selections', documentId, pageNumber] });
          toast({ title: '하이라이트 저장됨', description: text.slice(0, 80) });
          onAfterSave?.(text);
        })
        .catch(() => {
          toast({ title: '저장 실패', variant: 'destructive' });
        });
    };

    pageElement.addEventListener('mouseup', handleMouseUp);
    return () => pageElement.removeEventListener('mouseup', handleMouseUp);
  }, [pageElement, pageNumber, pdfPage, documentId, zoom, onAfterSave]);

  return null;
}
