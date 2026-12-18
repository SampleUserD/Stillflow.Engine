import { defineConfig } from 'vite';
import { stillflow_plugin } from '@stillflow/engine/vite';
import { dom } from '@stillflow/engine/vms';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  plugins: [stillflow_plugin({ targets: { 0: dom } })],
  build: {
    rollupOptions: {
      input: {
        fs: fileURLToPath(new URL('./file-system.html', import.meta.url)),
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        market: fileURLToPath(new URL('./market.html', import.meta.url)),
        redactor: fileURLToPath(new URL('./redactor.html', import.meta.url))
      },
    },
  },
});
