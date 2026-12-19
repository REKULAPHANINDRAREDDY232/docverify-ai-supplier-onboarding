import path from 'node:path';
import { config as loadEnv } from 'dotenv';

// Load local .env for shared non-secret defaults, then force test isolation.
loadEnv({ quiet: true });
loadEnv({ path: path.resolve(__dirname, '../../.env'), quiet: true });

process.env.NODE_ENV = 'test';
process.env.PORT = process.env.PORT ?? '4000';

function localTestDatabaseUrl(): string {
  if (process.env.TEST_DATABASE_URL) {
    return process.env.TEST_DATABASE_URL;
  }
  const user = process.env.POSTGRES_USER ?? 'postgres';
  const password = process.env.POSTGRES_PASSWORD ?? 'postgres';
  const port = process.env.POSTGRES_HOST_PORT ?? '5434';
  return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@127.0.0.1:${port}/docverify_ai_test?schema=public`;
}

// Dedicated test database — never reuse the development/production DATABASE_URL.
process.env.DATABASE_URL = localTestDatabaseUrl();

process.env.JWT_SECRET = process.env.TEST_JWT_SECRET ?? 'test-only-jwt-secret-value';
process.env.JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN ?? '8h';
process.env.CORS_ORIGIN = process.env.CORS_ORIGIN ?? 'http://localhost:5173';
process.env.COOKIE_SECURE = process.env.COOKIE_SECURE ?? 'false';
process.env.UPLOAD_DIR = process.env.UPLOAD_DIR ?? 'uploads-test';
process.env.MAX_UPLOAD_BYTES = process.env.MAX_UPLOAD_BYTES ?? '10485760';
process.env.OCR_ENABLED = process.env.OCR_ENABLED ?? 'true';
process.env.LLM_PROVIDER = 'disabled';
process.env.EMBEDDING_PROVIDER = 'local_deterministic';
process.env.QDRANT_URL = 'http://localhost:6333';
process.env.QDRANT_COLLECTION = 'docverify_kb_test';

// Ensure seed accounts from development .env are never required by tests.
process.env.SEED_ENABLED = 'false';
