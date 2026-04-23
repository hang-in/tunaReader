import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

// Mock react-pdf so jsdom doesn't need a real PDF rendering context
vi.mock('react-pdf', () => ({
  Document: ({ children }: { children: React.ReactNode }) => <div data-testid="pdf-doc">{children}</div>,
  Page: () => <div data-testid="pdf-page" />,
  pdfjs: { GlobalWorkerOptions: {} },
}));

// Mock pdfjs-setup import (worker URL setup is not needed in jsdom)
vi.mock('@/lib/pdfjs-setup', () => ({}));

// Mock the worker URL import that pdfjs-setup uses
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '' }));

import { PdfViewer } from '@/components/viewer/PdfViewer';

describe('PdfViewer', () => {
  it('shows loading text when fetch is pending', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      () => new Promise(() => {}) // never resolves
    );

    render(
      <PdfViewer
        documentId="test-doc-id"
        page={1}
        zoom={1}
        onNumPages={() => {}}
        onPageChange={() => {}}
      />
    );

    expect(screen.getByText('PDF 로딩 중...')).toBeTruthy();
    vi.restoreAllMocks();
  });

  it('shows loading text initially (before fetch resolves)', () => {
    vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(() => {})); // never resolves

    render(
      <PdfViewer
        documentId="other-doc-id"
        page={1}
        zoom={1}
        onNumPages={() => {}}
        onPageChange={() => {}}
      />
    );

    expect(screen.getAllByText('PDF 로딩 중...').length).toBeGreaterThan(0);
    vi.restoreAllMocks();
  });
});
