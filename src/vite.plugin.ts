import transformer from './stillflow-plugins/targets.plugin'

import type { Plugin } from "vite"
import { transformAsync } from "@babel/core"
import { Options } from '@/stillflow-new-compiler/vm-abstracts'

export function stillflow_plugin(options: Options): Plugin {
  return {
    name: 'vite-plugin-stillflow',
    enforce: 'pre',
    async transform(code, id) {
      const supported_id = id.endsWith('.tsx') || id.endsWith('.jsx')

      if (!supported_id) {
        return
      }

      const babel = await import('@babel/core')
      const parser = await import('@babel/parser')
      const node_module = await new Function("return import('node:module')")()
      const path = await new Function("return import('node:path')")()
      const fs = await new Function("return import('node:fs')")()

      const result = await transformAsync(code, {
        filename: id,
        plugins: [transformer({ babel, parser, node_module, path, fs }, options)],
        parserOpts: {
          plugins: ['jsx', 'typescript']
        },
        babelrc: false,
        configFile: false
      })

      return {
        code: result?.code ?? code,
        map: result?.map as any
      }
    }
  }
}