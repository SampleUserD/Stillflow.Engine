export default function ({ path, node_module, fs }) {
  const { createRequire } = node_module
  const { existsSync, statSync } = fs

  const require = createRequire(import.meta.url)

  return function resolve_import(source: string, filename: string): string | Error {
    try {
      return require.resolve(source, { paths: [path.dirname(filename)] })
    } catch (error) {
      const base = path.resolve(path.dirname(filename), source)
      const extensions = ['.ts', '.tsx', '.jsx', '.js']

      for (const extension of extensions) {
        const fullname = base + extension

        if (existsSync(fullname)) {
          return fullname
        }
      }

      if (existsSync(base) && statSync(base).isDirectory()) {
        for (const extension of extensions) {
          const fullname = path.join(base, `index${extension}`)

          if (existsSync(fullname)) {
            return fullname
          }
        }
      }

      return error
    }
  }
}