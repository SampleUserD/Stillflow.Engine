export function clean_jsx_text(raw: string): string {
  const lines = raw.split(/\r\n|\n|\r/)

  let out = String()

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].replace(/\t/g, ' ')

    if (i > 0) {
      line = line.replace(/^\s+/, '')
    }

    if (i < lines.length - 1) {
      line = line.replace(/\s+$/, '')
    }

    if (line) {
      out += (out && i > 0 ? ' ' : '') + line
    }
  }

  return out
}