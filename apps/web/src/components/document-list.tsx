import { Link } from '@tanstack/react-router';
import { useDocuments } from '@/hooks/use-documents';
import { Card, CardContent } from '@/components/ui/card';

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
    <div className="space-y-2">
      {data.items.map((doc) => (
        <Link key={doc.id} to="/documents/$id" params={{ id: doc.id }} search={{ page: 1 }} className="block">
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
      ))}
    </div>
  );
}
