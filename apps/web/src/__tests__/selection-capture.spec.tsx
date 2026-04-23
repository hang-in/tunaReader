import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import type { PDFPageProxy } from 'pdfjs-dist';

// Mock react-pdf
vi.mock('react-pdf', () => ({
  Document: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Page: () => <div />,
  pdfjs: { GlobalWorkerOptions: {} },
}));

// Mock toast
vi.mock('@/components/ui/use-toast', () => ({
  toast: vi.fn(),
}));

// Mock query client
vi.mock('@/lib/query-client', () => ({
  queryClient: { invalidateQueries: vi.fn() },
}));

import { SelectionCapture } from '@/components/viewer/SelectionCapture';

function makeMockViewport() {
  return {
    convertToPdfPoint: vi.fn((x: number, y: number) => [x, y] as [number, number]),
    convertToViewportPoint: vi.fn((x: number, y: number) => [x, y] as [number, number]),
    scale: 1,
    width: 612,
    height: 792,
  };
}

function makeMockPdfPage(): PDFPageProxy {
  return {
    getViewport: vi.fn(() => makeMockViewport()),
  } as unknown as PDFPageProxy;
}

describe('SelectionCapture', () => {
  it('renders nothing (null) when pdfPage is provided', () => {
    const div = document.createElement('div');
    const { container } = render(
      <SelectionCapture
        pageElement={div}
        pageNumber={1}
        pdfPage={makeMockPdfPage()}
        documentId="doc-123"
        zoom={1}
      />
    );
    expect(container.firstChild).toBeNull();
  });
});
