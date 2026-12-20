import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src'), 'server-only': path.resolve(import.meta.dirname, 'tests/stubs/empty.ts') } },
  test: {
    environment: 'node', testTimeout: 30000, fileParallelism: false,
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://postgres@127.0.0.1:54329/madvert',
      MT_ENCRYPTION_KEY: 'k0Wt2r9mB1o6bq3zU6c1y0WZ0Yb2x8uVQe8b9mT3QnA=',
      SHOPIFY_CLIENT_ID: 'test-client', SHOPIFY_CLIENT_SECRET: 'test-secret',
    },
  },
});
