import { crx } from '@crxjs/vite-plugin'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import manifest from './src/manifest.ts'

export default defineConfig({
    plugins: [react(), crx({ manifest })],
    server: {
        port: 5173,
        strictPort: true,
        cors: { origin: [/chrome-extension:\/\//] },
    },
    resolve: {
        tsconfigPaths: true,
    },
    build: {
        outDir: 'dist',
        emptyOutDir: true,
    },
})
