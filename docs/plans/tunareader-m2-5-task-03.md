---
plan: tunareader-m2-5
task: 03
title: 웹 — 삭제 버튼 + 확인 모달 + 중복 처리 UX
depends_on: [01, 02]
parallel_group: B
---

# Task 03 — 웹: 삭제 버튼 + 확인 모달 + 중복 처리 UX

## Changed files

**수정**:
- `apps/web/src/components/document-list.tsx` — 카드 우상단 쓰레기통 버튼 + 삭제 모달 상태
- `apps/web/src/components/upload-dropzone.tsx` — 409 duplicate 응답 처리 + 기존 문서 안내 다이얼로그
- `apps/web/src/hooks/use-documents.ts` — `useDeleteDocument` 뮤테이션 추가
- `apps/web/src/lib/api-documents.ts` — `deleteDocument(id)`, `UploadDuplicateError` 클래스 추가, `uploadDocument`의 에러 처리 확장
- `apps/web/src/__tests__/document-list.spec.tsx` — 삭제 인터랙션 테스트 1건
- `apps/web/src/__tests__/upload-dropzone.spec.tsx` — 중복 처리 테스트 1건 (파일 있으면 추가, 없으면 신규)

**새 파일**:
- `apps/web/src/components/ui/confirm-modal.tsx` — 간단한 모달 컴포넌트 (자체 구현 — shadcn alert-dialog 미설치 상태 유지)

## Change description

### 1. `ConfirmModal` 컴포넌트 (신규)

의존성 최소화를 위해 shadcn alert-dialog 도입 없이 자체 모달:

```tsx
// apps/web/src/components/ui/confirm-modal.tsx
import { Button } from './button';
import { Card } from './card';

interface Props {
  open: boolean;
  title: string;
  description?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'default' | 'destructive';
  onConfirm: () => void;
  onCancel: () => void;
  loading?: boolean;
}

export function ConfirmModal({
  open, title, description,
  confirmLabel = '확인', cancelLabel = '취소',
  variant = 'default', onConfirm, onCancel, loading,
}: Props) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
         onClick={onCancel}>
      <Card className="min-w-[320px] max-w-md mx-4 p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-semibold">{title}</h2>
        {description && <div className="text-sm text-muted-foreground">{description}</div>}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onCancel} disabled={loading}>{cancelLabel}</Button>
          <Button variant={variant === 'destructive' ? 'destructive' : 'default'}
                  onClick={onConfirm} disabled={loading}>
            {loading ? '처리 중...' : confirmLabel}
          </Button>
        </div>
      </Card>
    </div>
  );
}
```

Esc 키 닫기는 선택. 접근성 좀 더 챙기려면 `focus-trap-react` 도입하지만 본 Task는 최소 구현.

### 2. API 클라이언트 (`api-documents.ts`)

```ts
export class UploadDuplicateError extends Error {
  constructor(
    public existing: { id: string; originalFilename: string; createdAt: number }
  ) {
    super('duplicate');
  }
}

export async function uploadDocument(file: File): Promise<Document> {
  const fd = new FormData();
  fd.append('file', file);
  const res = await fetch('/api/documents', { method: 'POST', body: fd, credentials: 'include' });
  if (res.status === 409) {
    const body = await res.json().catch(() => ({}));
    if (body?.error === 'duplicate' && body.existing?.id) {
      throw new UploadDuplicateError(body.existing);
    }
  }
  if (!res.ok) throw await normalizeError(res);
  return res.json();
}

export async function deleteDocument(id: string): Promise<void> {
  const res = await fetch(`/api/documents/${id}`, { method: 'DELETE', credentials: 'include' });
  if (res.status === 404) throw new Error('not_found');
  if (!res.ok) throw new Error(`delete_failed_${res.status}`);
}
```

### 3. `useDeleteDocument` 훅 (`use-documents.ts`)

```ts
export function useDeleteDocument() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteDocument(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['documents'] });
    },
  });
}
```

### 4. `document-list.tsx` 수정

각 카드에 쓰레기통 아이콘 + 삭제 상태 관리:

```tsx
import { Trash2 } from 'lucide-react';
import { ConfirmModal } from './ui/confirm-modal';
import { useDeleteDocument } from '../hooks/use-documents';

export function DocumentList() {
  const { data } = useDocuments();
  const deleteM = useDeleteDocument();
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);

  const confirm = async () => {
    if (!pendingDelete) return;
    try {
      await deleteM.mutateAsync(pendingDelete.id);
      toast({ title: '삭제됨', description: pendingDelete.name });
      setPendingDelete(null);
    } catch (err) {
      toast({ title: '삭제 실패', description: String(err), variant: 'destructive' });
    }
  };

  return (
    <>
      <ul>
        {data?.items.map((doc) => (
          <li key={doc.id} className="group flex items-center justify-between ...">
            <Link to="/documents/$id" params={{ id: doc.id }}>
              {/* 기존 카드 내용 */}
            </Link>
            <button
              onClick={(e) => { e.preventDefault(); e.stopPropagation();
                setPendingDelete({ id: doc.id, name: doc.originalFilename }); }}
              className="opacity-0 group-hover:opacity-100 p-2 rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive"
              aria-label={`${doc.originalFilename} 삭제`}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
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
```

### 5. `upload-dropzone.tsx` — 409 분기

```tsx
import { useNavigate } from '@tanstack/react-router';
import { UploadDuplicateError } from '../lib/api-documents';
import { ConfirmModal } from './ui/confirm-modal';

export function UploadDropzone() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [duplicate, setDuplicate] = useState<UploadDuplicateError['existing'] | null>(null);

  const onDrop = useCallback(async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      await uploadDocument(file);
      queryClient.invalidateQueries({ queryKey: ['documents'] });
      toast({ title: '업로드 완료', description: file.name });
    } catch (err) {
      if (err instanceof UploadDuplicateError) {
        setDuplicate(err.existing);
        return;
      }
      toast({ title: '업로드 실패', description: String(err), variant: 'destructive' });
    }
  }, [queryClient]);

  return (
    <>
      {/* 기존 dropzone UI */}
      <ConfirmModal
        open={!!duplicate}
        title="이미 업로드한 문서입니다"
        description={
          <>
            같은 내용의 문서가 <strong>{duplicate?.originalFilename}</strong>으로 이미 업로드되어 있습니다.
          </>
        }
        confirmLabel="기존 문서 열기"
        cancelLabel="취소"
        onConfirm={() => {
          if (duplicate) navigate({ to: '/documents/$id', params: { id: duplicate.id } });
          setDuplicate(null);
        }}
        onCancel={() => setDuplicate(null)}
      />
    </>
  );
}
```

### 6. 테스트

**`document-list.spec.tsx`** (1건):
- `fetch` mock — GET `/api/documents` 반환 1건 + DELETE 204
- 렌더 후 Trash 버튼 클릭(opacity-0이지만 테스트 환경에서는 있음으로 취급) → 모달 출현 → "삭제" 확인 → DELETE fetch 호출 검증 + invalidate 트리거 확인

**`upload-dropzone.spec.tsx`** (1건):
- uploadDocument mock이 `UploadDuplicateError` throw → 다이얼로그 출현 + "기존 문서 열기" 클릭 시 navigate 호출 인자 확인

## Dependencies

- **선행 Task**: Task 01 (DELETE API), Task 02 (409 duplicate 응답)
- **npm 패키지**: 신규 없음 (`lucide-react::Trash2` 이미 shadcn 기본)
- **M1 의존**: `@tanstack/react-router::Link`, `useNavigate`

## Verification

```bash
# 1) 타입 체크
pnpm --filter @tunareader/web typecheck

# 2) 빌드
pnpm --filter @tunareader/web build

# 3) 단위 테스트
pnpm --filter @tunareader/web test
# 기대: document-list.spec + upload-dropzone.spec 신규 2건 + 기존 passed

# 4) 수동 E2E (서버·사이드카·웹 기동 + 로그인)
# Manual: 대시보드에 문서 1건 이상 있는 상태

# 4-1) 삭제 플로우
# Manual: 문서 카드 hover → 쓰레기통 아이콘 표시 → 클릭 → 모달 출현
# Manual: 모달에서 "취소" → 사라짐
# Manual: 다시 쓰레기통 → "삭제" → 카드 리스트에서 즉시 사라짐 + 토스트 "삭제됨"
# Manual: 브라우저 새로고침 후 해당 문서 여전히 없음 확인

# 4-2) 중복 업로드
# Manual: 이미 업로드된 PDF를 다시 드래그 앤 드롭
# Manual: "이미 업로드한 문서입니다" 다이얼로그 + 파일명 표시
# Manual: "기존 문서 열기" 클릭 → /documents/:existingId로 네비
# Manual: "취소" → 다이얼로그만 닫힘, 리스트 변화 없음

# 4-3) 삭제된 문서 재업로드 가능
# Manual: 삭제한 PDF를 다시 업로드 → 정상 201 + 새 docId
```

## Risks

- **쓰레기통 버튼 opacity-0 접근성**: 마우스 hover 기반은 키보드 사용자에게 불리. `focus-within`과 `focus` 변이도 포함해야 키보드 접근 가능. 완전 접근성은 추후 보강
- **모달 접근성**: 자체 모달은 role="dialog", aria-labelledby/aria-describedby 누락 시 스크린리더 이슈. 최소 구현 유지하되 role 속성만 추가 권장
- **Optimistic update 미적용**: 삭제 시 서버 응답 기다려야 리스트 갱신. 인지 지연 ~100ms. 대용량 문서 삭제(수천 청크 정리)는 수 초 걸릴 수 있으므로 `loading` 표시 필수
- **다중 클릭 방어**: `deleteM.isPending` 동안 confirm 버튼 disabled → double submit 방지
- **409 처리 중 state leak**: 중복 다이얼로그가 열려있는 동안 다른 파일 드롭하면 state overwrite. 원하면 기존 드롭 무시 또는 queue — M2.5 범위 밖
- **파일명 escape**: description에 `<strong>{pendingDelete.name}</strong>`은 React가 자동 escape. XSS 없음
- **Link과 Trash 버튼 중첩 클릭**: `<Link>` 안에 `<button>`이면 클릭 이벤트가 Link로 버블링 가능 → `e.preventDefault(); e.stopPropagation()` 필수
- **useNavigate 호출 시점**: `setDuplicate(null)`과 순서. navigate 후 state 정리 순서 중요(state 먼저 업데이트하면 unmount → navigate 무효)

## Scope boundary

이 Task에서 **수정 금지**:
- `apps/server/**`, `sidecar/py/**`, `packages/db/**`, `packages/shared/**`
- `apps/web/src/routes/documents.$id.tsx`, `/auth/**`, `/login.tsx` — 기존 라우트 수정 금지
- `apps/web/src/components/viewer/**` — 뷰어 컴포넌트 건드리지 않음
- `apps/web/src/components/ui/{button,card,input,toaster,use-toast}.tsx` — 수정 금지. `confirm-modal.tsx`만 신규
- `apps/web/src/hooks/use-search.ts`, `use-parse-status.ts`, `use-embed-status.ts`, `use-me.ts`, `use-document.ts`, `use-blocks.ts`, `use-markdown.ts`, `use-selections.ts` — 본 Task는 `use-documents.ts`만 확장

이 Task가 건드리는 영역: `components/document-list.tsx`, `components/upload-dropzone.tsx`, `components/ui/confirm-modal.tsx`(신규), `hooks/use-documents.ts`(mutation 추가), `lib/api-documents.ts`(deleteDocument·UploadDuplicateError·upload 에러 처리), 테스트 파일 1~2개.
