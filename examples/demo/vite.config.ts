import { defineConfig } from 'vite'
import { stillflow_plugin } from 'stillflow.engine/vite'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  plugins: [stillflow_plugin()],
})
