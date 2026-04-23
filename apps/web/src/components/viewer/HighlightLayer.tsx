import { Fragment } from 'react';
import type { PDFPageProxy } from 'pdfjs-dist';
import { useSelections } from '@/hooks/use-selections';
import { pdfRectToDom } from '@/lib/pdf-coords';

interface Props {
  pageElement: HTMLElement | null;
  pageNumber: number;
  pdfPage: PDFPageProxy | null;
  documentId: string;
  zoom: number;
}

export function HighlightLayer({ pageElement, pageNumber, pdfPage, documentId, zoom }: Props) {
  const { data: selections = [] } = useSelections(documentId, pageNumber);

  if (!pageElement || !pdfPage || selections.length === 0) return null;

  const viewport = pdfPage.getViewport({ scale: zoom });

  return (
    <div className="absolute inset-0 pointer-events-none">
      {selections.map((sel) => (
        <Fragment key={sel.id}>
          {sel.rects.map((r, i) => {
            const pos = pdfRectToDom(r, viewport);
            return (
              <div
                key={`${sel.id}-${i}`}
                className="absolute bg-yellow-300/40 mix-blend-multiply"
                style={{
                  left: pos.left,
                  top: pos.top,
                  width: pos.width,
                  height: pos.height,
                }}
              />
            );
          })}
        </Fragment>
      ))}
    </div>
  );
}
