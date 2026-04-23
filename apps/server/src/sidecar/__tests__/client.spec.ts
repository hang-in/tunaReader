import { describe, it, expect, vi } from 'vitest';

vi.mock('../../env.js', () => ({
  env: {
    NODE_ENV: 'test',
    PY_SIDECAR_URL: 'http://127.0.0.1:8001',
    SESSION_SECRET: 'testsecret_at_least_32_chars_long_here_ok',
    APP_BASE_URL: 'http://localhost:5173',
    LOG_LEVEL: 'silent',
  },
}));

vi.mock('../../logger.js', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

const { sidecarHealth, SidecarError } = await import('../client.js');

describe('sidecarHealth', () => {
  it('returns parsed body on 200', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ status: 'ok', version: '0.1.0' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    await expect(sidecarHealth()).resolves.toEqual({ status: 'ok', version: '0.1.0' });
    spy.mockRestore();
  });

  it('throws SidecarError on 5xx', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('err', { status: 503 }),
    );
    await expect(sidecarHealth()).rejects.toBeInstanceOf(SidecarError);
    spy.mockRestore();
  });
});
