import { createRoute, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { rootRoute } from './__root';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { toast } from '@/components/ui/use-toast';
import { apiFetch } from '@/lib/api';
import { queryClient } from '@/lib/query-client';

function LoginPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [showInvite, setShowInvite] = useState(false);
  const [loading, setLoading] = useState(false);

  async function handleMagicLink(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiFetch<{ sent: boolean; previewUrl?: string }>(
        '/api/auth/magic-link/request',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email }),
        },
      );
      toast({ title: '이메일을 확인하세요', description: '매직링크가 발송되었습니다.' });
      if (res.previewUrl) {
        window.open(res.previewUrl, '_blank');
      }
    } catch {
      toast({ title: '오류', description: '이메일 발송에 실패했습니다.', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      await apiFetch('/api/auth/invite/redeem', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code, email }),
      });
      const res = await apiFetch<{ sent: boolean; previewUrl?: string }>(
        '/api/auth/magic-link/request',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email }),
        },
      );
      toast({ title: '이메일을 확인하세요', description: '매직링크가 발송되었습니다.' });
      if (res.previewUrl) {
        window.open(res.previewUrl, '_blank');
      }
    } catch (err: unknown) {
      const status = (err as { status?: number }).status;
      const msg =
        status === 409 ? '이미 사용된 초대코드입니다.' :
        status === 400 ? '이메일 또는 코드가 올바르지 않습니다.' :
        '초대코드 처리 중 오류가 발생했습니다.';
      toast({ title: '오류', description: msg, variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-2xl">tunaReader</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={handleMagicLink} className="space-y-3">
            <Input
              type="email"
              placeholder="이메일 주소"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <Button type="submit" className="w-full" disabled={loading}>
              매직링크 받기
            </Button>
          </form>

          <button
            type="button"
            className="text-sm text-muted-foreground underline"
            onClick={() => setShowInvite(!showInvite)}
          >
            초대코드가 있나요?
          </button>

          {showInvite && (
            <form onSubmit={handleInvite} className="space-y-3 pt-2 border-t">
              <Input
                placeholder="초대코드"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
              />
              <Button type="submit" variant="secondary" className="w-full" disabled={loading}>
                초대코드로 가입
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: LoginPage,
});
