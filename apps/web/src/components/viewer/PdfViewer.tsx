import { useState, useEffect, useRef } from 'react';
import { Document, Page } from 'react-pdf';
import type { PDFPageProxy } from 'pdfjs-dist';
import 'react-pdf/dist/Page/TextLayer.css';
import 'react-pdf/dist/Page/AnnotationLayer.css';
import { SelectionCapture } from './SelectionCapture';
import { HighlightLayer } from './HighlightLayer';

interface Props {
  documentId: string;
  page: number;
  zoom: number;
  onNumPages: (n: number) => void;
  onPageChange: (page: number) => void;
  onAfterSave?: (text: string) => void;
}

export function PdfViewer({ documentId, page, zoom, onNumPages, onAfterSave }: Props) {
  const [file, setFile] = useState<Blob | null>(null);
  const [pdfPage, setPdfPage] = useState<PDFPageProxy | null>(null);
  const pageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch(`/api/documents/${documentId}/original`, { credentials: 'include' });
        if (!res.ok) { setFile(null); return; }
        const blob = await res.blob();
        if (alive) setFile(blob);
      } catch {
        if (alive) setFile(null);
      }
    })();
    return () => { alive = false; };
  }, [documentId]);

  if (!file) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground text-sm">
        PDF 로딩 중...
      </div>
    );
  }

  return (
    <Document
      file={file}
      onLoadSuccess={({ numPages }) => { onNumPages(numPages); }}
      loading={
        <div className="flex h-full items-center justify-center text-muted-foreground text-sm">
          PDF 렌더링 중...
        </div>
      }
    >
      <div className="relative" ref={pageRef}>
        <Page
          pageNumber={page}
          scale={zoom}
          renderTextLayer
          renderAnnotationLayer={false}
          onRenderSuccess={(p) => { setPdfPage(p as unknown as PDFPageProxy); }}
        />
        <SelectionCapture
          pageElement={pageRef.current}
          pageNumber={page}
          pdfPage={pdfPage}
          documentId={documentId}
          zoom={zoom}
          onAfterSave={onAfterSave}
        />
        <HighlightLayer
          pageElement={pageRef.current}
          pageNumber={page}
          pdfPage={pdfPage}
          documentId={documentId}
          zoom={zoom}
        />
      </div>
    </Document>
  );
}
