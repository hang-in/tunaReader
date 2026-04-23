import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/components/ui/use-toast', () => ({
  toast: vi.fn(),
}));

const mockNavigate = vi.fn();
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>();
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

let capturedOnDrop: ((files: File[]) => Promise<void>) | undefined;
vi.mock('react-dropzone', () => ({
  useDropzone: vi.fn((options: { onDrop?: (files: File[]) => Promise<void>; disabled?: boolean }) => {
    capturedOnDrop = options.onDrop;
    return {
      getRootProps: () => ({ 'data-testid': 'dropzone' }),
      getInputProps: () => ({}),
      isDragActive: false,
    };
  }),
}));

vi.mock('@/lib/api-documents', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-documents')>();
  return {
    ...actual,
    uploadDocument: vi.fn(),
  };
});

function wrapper({ children }: { children: React.ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

import { UploadDropzone } from '@/components/upload-dropzone';
import { UploadDuplicateError } from '@/lib/api-documents';

describe('UploadDropzone', () => {
  beforeEach(() => {
    capturedOnDrop = undefined;
    mockNavigate.mockReset();
    vi.restoreAllMocks();
  });

  it('shows duplicate dialog and navigates to existing doc on confirm', async () => {
    const { uploadDocument } = await import('@/lib/api-documents');
    vi.mocked(uploadDocument).mockRejectedValueOnce(
      new UploadDuplicateError({ id: 'existing-doc-id', originalFilename: 'dup.pdf', createdAt: Date.now() }),
    );

    render(<UploadDropzone />, { wrapper });

    await act(async () => {
      await capturedOnDrop?.([new File(['%PDF-1.4'], 'dup.pdf', { type: 'application/pdf' })]);
    });

    await waitFor(() => {
      expect(screen.getByText('이미 업로드한 문서입니다')).toBeTruthy();
    });

    const openBtn = screen.getByText('기존 문서 열기');
    await act(async () => {
      fireEvent.click(openBtn);
    });

    expect(mockNavigate).toHaveBeenCalledWith({
      to: '/documents/$id',
      params: { id: 'existing-doc-id' },
      search: { page: 1 },
    });
  });

  it('closes duplicate dialog on cancel without navigating', async () => {
    const { uploadDocument } = await import('@/lib/api-documents');
    vi.mocked(uploadDocument).mockRejectedValueOnce(
      new UploadDuplicateError({ id: 'existing-doc-id', originalFilename: 'dup.pdf', createdAt: Date.now() }),
    );

    render(<UploadDropzone />, { wrapper });

    await act(async () => {
      await capturedOnDrop?.([new File(['%PDF-1.4'], 'dup.pdf', { type: 'application/pdf' })]);
    });

    await waitFor(() => {
      expect(screen.getByText('이미 업로드한 문서입니다')).toBeTruthy();
    });

    const cancelBtn = screen.getByText('취소');
    await act(async () => {
      fireEvent.click(cancelBtn);
    });

    await waitFor(() => {
      expect(screen.queryByText('이미 업로드한 문서입니다')).toBeNull();
    });
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
