import path from "path"
import { existsSync, statSync } from "fs"

function resolve(source: string, filename: string): string | Error {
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