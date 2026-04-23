import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),
  DATA_DIR: z.string().default('./data'),
  DB_PATH: z.string().default('./data/tunareader.db'),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be 32+ chars'),
  APP_BASE_URL: z.string().url(),
  SMTP_HOST: z.string(),
  SMTP_PORT: z.coerce.number().int().positive(),
  SMTP_USER: z.string(),
  SMTP_PASS: z.string(),
  SMTP_FROM: z.string(),
  PY_SIDECAR_URL: z.string().url().default('http://127.0.0.1:8001'),
  SQLITE_VEC_EXT_PATH: z.string().optional(),
  PARSE_JOB_POLL_MS: z.coerce.number().int().positive().default(2000),
  PARSE_JOB_RETRY_MAX: z.coerce.number().int().min(0).default(1),
  PARSE_JOB_TIMEOUT_MS: z.coerce.number().int().positive().default(1800000),
  EMBED_JOB_RETRY_MAX: z.coerce.number().int().min(0).default(2),
  EMBED_BATCH_SIZE: z.coerce.number().int().positive().default(32),
  CHUNK_TARGET_TOKENS: z.coerce.number().int().positive().default(300),
  CHUNK_OVERLAP_TOKENS: z.coerce.number().int().min(0).default(50),
  LOG_LEVEL: z
    .enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal'])
    .default('info'),
  SEARCH_RRF_K: z.coerce.number().int().min(1).default(60),
});

const result = EnvSchema.safeParse(process.env);
if (!result.success) {
  console.error('Invalid environment variables:', result.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = result.data;
