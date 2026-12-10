import { defineConfig } from 'vitest/config'

// Separate config so unit tests don't load the crx plugin.
// - `*.test.ts`                 → node environment (pure logic)
// - `*.dom.test.ts(x)`          → jsdom environment (hooks / components) + jest-dom matchers
export default defineConfig({
    resolve: {
        tsconfigPaths: true,
    },
    test: {
        projects: [
            {
                test: {
                    name: 'node',
                    environment: 'node',
                    include: ['src/**/*.test.ts'],
                    exclude: ['src/**/*.dom.test.ts'],
                },
            },
            {
                test: {
                    name: 'dom',
                    environment: 'jsdom',
                    include: ['src/**/*.dom.test.{ts,tsx}'],
                    setupFiles: ['src/test/setup.dom.ts'],
                },
            },
        ],
    },
})
