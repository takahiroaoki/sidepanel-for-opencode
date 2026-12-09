import { defineConfig } from 'vitest/config'

// Separate config so unit tests don't load the crx plugin.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
