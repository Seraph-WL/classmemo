import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()],
  test: {
    include: ['apps/desktop/**/*.{test,spec}.{ts,tsx}', 'packages/shared/**/*.{test,spec}.ts'],
    environment: 'jsdom', testTimeout: 15_000, restoreMocks: true, clearMocks: true,
  },
});
