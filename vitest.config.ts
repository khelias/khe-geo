import { defineConfig } from 'vitest/config';

// tests/*.mjs are node's own
export default defineConfig({ test: { include: ['tests/**/*.test.ts'] } });
