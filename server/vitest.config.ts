import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    env: {
      DATABASE_URL: 'postgres://wms_api:test@localhost:5432/wms_test',
      AUTH_JWT_SECRET: 'test-secret-for-vitest-only-32-chars',
      NODE_ENV: 'test',
    },
  },
})