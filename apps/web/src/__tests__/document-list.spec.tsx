import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/query-client', () => ({
  queryClient: new QueryClient(),
}));

vi.mock('@/components/ui/use-toast', () => ({
  toast: vi.fn(),
}));

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>();
  return {
    ...actual,
    Link: ({ children, className }: { children: React.ReactNode; to: string; params?: unknown; search?: unknown; className?: string }) => (
      <a href="#" className={className}>{children}</a>
    ),
  };
});

function wrapper({ children }: { children: React.ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

const mockDoc = {
  id: 'doc-123',
  userId: 'user-1',
  originalFilename: 'sample.pdf',
  byteSize: 1024,
  sha256: 'abc'.padEnd(64, '0'),
  storedPath: '/data/sample.pdf',
  status: 'parsed' as const,
  createdAt: Date.now() - 60_000,
};

import { DocumentList } from '@/components/document-list';

describe('DocumentList', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders document with trash button and handles delete confirmation', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const method = init?.method ?? (input instanceof Request ? input.method : 'GET');

      if (method === 'DELETE') {
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return Promise.resolve(
        new Response(JSON.stringify({ items: [mockDoc] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    });

    render(<DocumentList />, { wrapper });

    await waitFor(() => {
      expect(screen.getByText('sample.pdf')).toBeTruthy();
    });

    const trashBtn = screen.getByLabelText('sample.pdf 삭제');
    await act(async () => {
      fireEvent.click(trashBtn);
    });

    await waitFor(() => {
      expect(screen.getByText('문서 삭제')).toBeTruthy();
    });

    const cancelBtn = screen.getByText('취소');
    await act(async () => {
      fireEvent.click(cancelBtn);
    });

    await waitFor(() => {
      expect(screen.queryByText('문서 삭제')).toBeNull();
    });
  });

  it('calls DELETE endpoint on confirm', async () => {
    let deleteCalled = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
      if (method === 'DELETE') {
        deleteCalled = true;
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return Promise.resolve(
        new Response(JSON.stringify({ items: [mockDoc] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    });

    render(<DocumentList />, { wrapper });

    await waitFor(() => {
      expect(screen.getByText('sample.pdf')).toBeTruthy();
    });

    const trashBtn = screen.getByLabelText('sample.pdf 삭제');
    await act(async () => {
      fireEvent.click(trashBtn);
    });

    await waitFor(() => {
      expect(screen.getByText('삭제')).toBeTruthy();
    });

    const confirmBtn = screen.getByText('삭제');
    await act(async () => {
      fireEvent.click(confirmBtn);
    });

    await waitFor(() => {
      expect(deleteCalled).toBe(true);
    });
  });
});
