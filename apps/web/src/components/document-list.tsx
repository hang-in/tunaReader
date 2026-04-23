import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Trash2 } from 'lucide-react';
import { useDocuments, useDeleteDocument } from '@/hooks/use-documents';
import { Card, CardContent } from '@/components/ui/card';
import { ConfirmModal } from '@/components/ui/confirm-modal';
import { toast } from '@/components/ui/use-toast';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatRelativeTime(ts: number): string {
  const diff = Date.now() - ts;
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return '방금 전';
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}시간 전`;
  const days = Math.floor(hours / 24);
  return `${days}일 전`;
}

export function DocumentList() {
  const { data, isLoading } = useDocuments();
  const deleteM = useDeleteDocument();
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);

  const confirm = async () => {
    if (!pendingDelete) return;
    try {
      await deleteM.mutateAsync(pendingDelete.id);
      toast({ title: '삭제됨', description: pendingDelete.name });
      setPendingDelete(null);
    } catch {
      toast({ title: '삭제 실패', description: '문서를 삭제하지 못했습니다.', variant: 'destructive' });
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-2 animate-pulse">
        {[1, 2].map((i) => (
          <div key={i} className="h-14 bg-muted rounded-lg" />
        ))}
      </div>
    );
  }

  if (!data?.items.length) {
    return (
      <div className="border rounded-lg p-8 text-center text-sm text-muted-foreground">
        아직 업로드된 문서가 없습니다.
      </div>
    );
  }

  return (
    <>
      <div className="space-y-2">
        {data.items.map((doc) => (
          <div key={doc.id} className="group relative flex items-center">
            <Link
              to="/documents/$id"
              params={{ id: doc.id }}
              search={{ page: 1 }}
              className="block flex-1 min-w-0"
            >
              <Card className="hover:bg-muted/40 transition-colors cursor-pointer">
                <CardContent className="py-3 px-4 flex items-center justify-between">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="text-muted-foreground">▫</span>
                    <span className="text-sm font-medium truncate">
                      {doc.originalFilename}
                    </span>
                  </div>
                  <div className="flex items-center gap-4 text-xs text-muted-foreground shrink-0 ml-4">
                    <span>{formatBytes(doc.byteSize)}</span>
                    <span>{formatRelativeTime(doc.createdAt)}</span>
                  </div>
                </CardContent>
              </Card>
            </Link>
            <button
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setPendingDelete({ id: doc.id, name: doc.originalFilename });
              }}
              className="absolute right-2 opacity-0 group-hover:opacity-100 focus:opacity-100 p-2 rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-opacity"
              aria-label={`${doc.originalFilename} 삭제`}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
      <ConfirmModal
        open={!!pendingDelete}
        title="문서 삭제"
        description={
          <>
            <strong>{pendingDelete?.name}</strong>과 관련된 하이라이트·청크·임베딩이 함께 삭제됩니다. 되돌릴 수 없습니다.
          </>
        }
        confirmLabel="삭제"
        variant="destructive"
        onConfirm={confirm}
        onCancel={() => setPendingDelete(null)}
        loading={deleteM.isPending}
      />
    </>
  );
}
