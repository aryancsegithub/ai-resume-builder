import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
dotenv.config(); // also load local .env if present

export interface AppConfig {
  port: number;
  nodeEnv: string;
  frontendUrl: string;
  jwtSecret: string;
  jwtExpiresIn: string;
  databaseUrl: string;
  sqlitePath: string;
  redisUrl: string;
  geminiApiKey: string;
  geminiModel: string;
  geminiEmbeddingModel: string;
  quota: {
    rpmLimit: number;
    rpdLimit: number;
    tpmLimit: number;
    embeddingRpmLimit: number;
    embeddingRpdLimit: number;
  };
  bulk: {
    batchSize: number;
    workerConcurrency: number;
    workerPollIntervalMs: number;
    maxJobRetries: number;
    baseRetryDelayMs: number;
    maxUploadFiles: number;
    maxFileSizeMb: number;
    uploadDir: string;
  };
}

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const config: AppConfig = {
  port: intEnv('PORT', 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:3000',
  jwtSecret: process.env.JWT_SECRET || 'dev-insecure-secret-change-in-production',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  databaseUrl: process.env.DATABASE_URL || '',
  sqlitePath: process.env.SQLITE_PATH || path.resolve(process.cwd(), 'data/app.db'),
  redisUrl: process.env.REDIS_URL || '',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  geminiEmbeddingModel: process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-001',
  quota: {
    rpmLimit: intEnv('GEMINI_RPM_LIMIT', 15),
    rpdLimit: intEnv('GEMINI_RPD_LIMIT', 1500),
    tpmLimit: intEnv('GEMINI_TPM_LIMIT', 1000000),
    embeddingRpmLimit: intEnv('GEMINI_EMBEDDING_RPM_LIMIT', 1500),
    embeddingRpdLimit: intEnv('GEMINI_EMBEDDING_RPD_LIMIT', 50000),
  },
  bulk: {
    batchSize: intEnv('BULK_BATCH_SIZE', 10),
    workerConcurrency: intEnv('WORKER_CONCURRENCY', 3),
    workerPollIntervalMs: intEnv('WORKER_POLL_INTERVAL_MS', 2000),
    maxJobRetries: intEnv('MAX_JOB_RETRIES', 5),
    baseRetryDelayMs: intEnv('BASE_RETRY_DELAY_MS', 2000),
    maxUploadFiles: intEnv('MAX_UPLOAD_FILES', 500),
    maxFileSizeMb: intEnv('MAX_FILE_SIZE_MB', 10),
    uploadDir: process.env.UPLOAD_DIR || path.resolve(process.cwd(), 'uploads'),
  },
};
