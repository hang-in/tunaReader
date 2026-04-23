import { describe, it, expect, vi } from 'vitest';

vi.mock('../env.js', () => ({
  env: {
    NODE_ENV: 'test',
    PORT: 3001,
    DATA_DIR: './data',
    DB_PATH: ':memory:',
    SESSION_SECRET: 'testsecret_at_least_32_chars_long_here',
    APP_BASE_URL: 'http://localhost:5173',
    SMTP_HOST: 'smtp.ethereal.email',
    SMTP_PORT: 587,
    SMTP_USER: '',
    SMTP_PASS: '',
    SMTP_FROM: 'test@example.com',
    PY_SIDECAR_URL: 'http://127.0.0.1:8001',
    LOG_LEVEL: 'silent',
  },
}));

vi.mock('../logger.js', () => ({
  logger: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock('../db.js', () => ({
  db: {},
  closeDb: vi.fn(),
}));

const { app } = await import('../app.js');

describe('GET /api/health', () => {
  it('returns 200 with status ok', async () => {
    const req = new Request('http://localhost/api/health');
    const res = await app.fetch(req);
    expect(res.status).toBe(200);
    const body = await res.json() as { status: string };
    expect(body.status).toBe('ok');
  });
});
