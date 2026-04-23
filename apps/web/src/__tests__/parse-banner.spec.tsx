import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/query-client', () => ({
  queryClient: new QueryClient(),
}));

vi.mock('@/components/ui/use-toast', () => ({
  toast: vi.fn(),
}));

import { ParseStatusBanner } from '@/components/viewer/ParseStatusBanner';

function makeFetchMock(data: unknown) {
  return vi.fn().mockResolvedValue({
    ok: true,
    json: () => Promise.resolve(data),
  });
}

function wrapper({ children }: { children: React.ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

describe('ParseStatusBanner', () => {
  it('renders null when documentStatus is parsed', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      makeFetchMock({ documentStatus: 'parsed', job: null }),
    );
    const { container } = render(<ParseStatusBanner id="doc1" />, { wrapper });
    // Wait for query to settle
    await new Promise((r) => setTimeout(r, 50));
    // Banner should not render (null)
    expect(container.firstChild).toBeNull();
    vi.restoreAllMocks();
  });

  it('renders spinner and "파싱 중" when status is parsing', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      makeFetchMock({ documentStatus: 'parsing', job: { status: 'processing', attempts: 0 } }),
    );
    render(<ParseStatusBanner id="doc2" />, { wrapper });
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.getByText(/파싱 중/)).toBeTruthy();
    vi.restoreAllMocks();
  });

  it('renders error message and retry button when status is failed', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      makeFetchMock({
        documentStatus: 'failed',
        job: { status: 'failed', attempts: 2, lastError: 'OOM error' },
      }),
    );
    render(<ParseStatusBanner id="doc3" />, { wrapper });
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.getByText(/파싱 실패/)).toBeTruthy();
    expect(screen.getByText(/OOM error/)).toBeTruthy();
    expect(screen.getByText('다시 시도')).toBeTruthy();
    vi.restoreAllMocks();
  });
});
