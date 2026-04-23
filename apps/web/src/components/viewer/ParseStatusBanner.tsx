import { useState } from 'react';
import { useParseStatus } from '@/hooks/use-parse-status';
import { queryClient } from '@/lib/query-client';
import { toast } from '@/components/ui/use-toast';

interface Props {
  id: string;
}

export function ParseStatusBanner({ id }: Props) {
  const { data } = useParseStatus(id);
  const [retrying, setRetrying] = useState(false);

  if (!data) return null;
  const s = data.documentStatus;
  if (s === 'parsed') return null;

  async function retry() {
    if (retrying) return;
    setRetrying(true);
    try {
      const res = await fetch(`/api/documents/${id}/parse`, {
        method: 'POST',
        credentials: 'include',
      });
      if (res.ok) {
        void queryClient.invalidateQueries({ queryKey: ['parse-status', id] });
      } else {
        toast({ title: '재시도 실패', variant: 'destructive' });
      }
    } catch {
      toast({ title: '재시도 실패', variant: 'destructive' });
    } finally {
      setRetrying(false);
    }
  }

  if (s === 'failed') {
    return (
      <div className="bg-red-50 border-b border-red-200 px-4 py-2 flex items-center justify-between shrink-0">
        <span className="text-sm text-red-700">
          파싱 실패: {data.job?.lastError ?? '알 수 없는 오류'}
        </span>
        <button
          type="button"
          disabled={retrying}
          onClick={() => void retry()}
          className="text-xs px-2 py-1 border border-red-300 rounded hover:bg-red-100 disabled:opacity-50"
        >
          {retrying ? '재시도 중...' : '다시 시도'}
        </button>
      </div>
    );
  }

  // uploaded or parsing
  return (
    <div className="bg-muted/60 border-b px-4 py-2 text-sm text-muted-foreground flex items-center gap-2 shrink-0">
      <span className="inline-block h-3 w-3 rounded-full border-2 border-current border-t-transparent animate-spin" />
      마크다운 파싱 중... (수 분 걸릴 수 있습니다)
    </div>
  );
}
