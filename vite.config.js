import { defineConfig } from 'vite'
import { resolve } from 'path'
import dts from 'vite-plugin-dts'
import { existsSync } from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'

const plugin_path = path.resolve('./dist/vite.es.js')
const vms_path = path.resolve('./dist/vms.es.js')
const has_built_plugin = existsSync(plugin_path) && existsSync(vms_path)
const imports = has_built_plugin
  ? [(await import(pathToFileURL(plugin_path).href)), (await import(pathToFileURL(vms_path).href))]
  : []
const plugins = has_built_plugin
  ? [imports[0].stillflow_plugin({ targets: { 0: imports[1].dom, dom: imports[1].dom, canvas: imports[1].canvas } })]
  : []

export default defineConfig(({ mode }) => {
  if (mode === 'production') {
    return {
      plugins: [
        dts({
          tsconfigPath: './tsconfig.json',
          entryRoot: './src',
          outDir: './dist',
          include: ['src'],
          exclude: ['dist', 'node_modules', 'src/stillflow-examples']
        })
      ],
      build: {
        emptyOutDir: true,
        minify: false,
        lib: {
          // Точка входа твоей библиотеки
          entry: {
            index: resolve(import.meta.dirname, 'src/index.ts'),
            vite: resolve(import.meta.dirname, 'src/vite.plugin.ts'),
            vms: resolve(import.meta.dirname, 'src/targets.index.ts')
          },

          // Имя глобальной переменной (нужно только для UMD/IIFE)
          name: 'Stillflow',

          // Как называть выходные файлы
          fileName: (format, entryName) => `${entryName}.${format}.js`,

          // Форматы: 'es' для современных сборщиков, 'cjs' для Node.js
          formats: ['es', 'cjs']
        },
        rollupOptions: {
          // ВАЖНО: вынеси все зависимости, которые не должны попасть в бандл
          external: ['vite', '@babel/core', 'fs', 'path'],
        }
      }
    }
  }

  return {
    base: '/output/',
    plugins,
    resolve: {
      alias: [
        { find: /^@stillflow\/engine$/, replacement: path.resolve(__dirname, 'src/index.ts') },
        { find: '@', replacement: path.resolve(__dirname, 'src') },
      ],
    },
    build: {
      minify: false,
      esbuild: {
        loader: 'tsx', // <-- Явно указываем загрузчик для TSX
        include: /src\/.*\.tsx?$/, // Применяем ко всем .ts и .tsx в src
      },
      outDir: 'output'
    }
  }
})
