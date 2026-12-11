import { defineConfig } from 'vitest/config'
import { fileURLToPath, URL } from 'node:url'
import { stillflow_plugin } from './dist/vite.es.js'
import { dom } from './dist/vms.es.js'

export default defineConfig({
  plugins: [
    stillflow_plugin({
      targets: { 0: dom }
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'jsdom',
  },
})
