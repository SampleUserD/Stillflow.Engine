import { defineConfig } from 'vite'
import { stillflow_plugin } from 'stillflow.engine/vite'
import { fileURLToPath } from 'node:url'
import { dom } from 'stillflow.engine/vms'

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  plugins: [
    stillflow_plugin({
      targets: {
        0: dom
      }
    })
  ],
})
