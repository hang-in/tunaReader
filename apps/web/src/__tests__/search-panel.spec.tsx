import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useSearchStore } from '@/stores/search-store';

vi.mock('@/lib/api-search', () => ({
  postSearch: vi.fn(),
}));

function wrapper({ children }: { children: React.ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

function makeFetchMock(data: unknown) {
  return vi.fn().mockResolvedValue({
    ok: true,
    json: () => Promise.resolve(data),
  });
}

import { SearchPanel } from '@/components/viewer/SearchPanel';

describe('SearchPanel', () => {
  beforeEach(() => {
    useSearchStore.setState({ isOpen: false, query: '' });
    vi.restoreAllMocks();
  });

  it('임베딩 미완료 시 input disabled', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      makeFetchMock({ latest: null, chunksCount: 0 }),
    );

    act(() => useSearchStore.setState({ isOpen: true }));

    render(<SearchPanel documentId="d1" onJump={() => {}} />, { wrapper });

    await waitFor(() => {
      expect(screen.getByPlaceholderText('이 문서에서 찾기...')).toBeTruthy();
    });

    const input = screen.getByPlaceholderText('이 문서에서 찾기...') as HTMLInputElement;
    expect(input.disabled).toBe(true);
  });

  it('임베딩 완료 후 검색 결과 렌더링 + onJump 호출', async () => {
    const { postSearch } = await import('@/lib/api-search');
    vi.mocked(postSearch).mockResolvedValue({
      items: [
        {
          chunkId: 'c1',
          score: 0.9,
          pageStart: 3,
          pageEnd: 3,
          sectionPath: '요약',
          textPreview: '테스트 내용',
          blockIds: [],
          bm25Rank: 1,
          vecRank: 1,
        },
      ],
      took: { tokenizeMs: 5, embedMs: 10, ftsMs: 3, vecMs: 3, fuseMs: 1, totalMs: 22 },
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(
      makeFetchMock({ latest: { status: 'succeeded' }, chunksCount: 5 }),
    );

    act(() => useSearchStore.setState({ isOpen: true, query: '테스트' }));

    const onJump = vi.fn();
    render(<SearchPanel documentId="d1" onJump={onJump} />, { wrapper });

    // wait for embed status to load (input enabled)
    await waitFor(() => {
      const input = screen.getByPlaceholderText('이 문서에서 찾기...') as HTMLInputElement;
      expect(input.disabled).toBe(false);
    });

    // click search button
    fireEvent.click(screen.getByRole('button', { name: '검색' }));

    // wait for result
    await waitFor(() => {
      expect(screen.getByText('테스트 내용')).toBeTruthy();
    });

    // click on result item to trigger onJump
    fireEvent.click(screen.getByText('테스트 내용'));
    expect(onJump).toHaveBeenCalledWith(3, 'c1');
  });
});
