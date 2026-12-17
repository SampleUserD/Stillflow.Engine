import { DesugaringNode, guard, pipe, RegId } from '@/stillflow-new-compiler/00-00-shared'
import { LoweringContext, LoweringPlugin, attach_register } from '../core'

export function is_purely_static(node: DesugaringNode): boolean {
  if (node.kind === 'static-text') {
    return true
  }

  if (node.kind === 'static-element') {
    return node.children.every(is_purely_static)
  }

  return false
}

export function serialize_pure_html(node: DesugaringNode): string {
  if (node.kind === 'static-text') {
    return node.value
  }

  if (node.kind === 'static-element') {
    const attrs = Object.entries(node.static_attributes)
      .map(([k, v]) => ` ${k}="${v.replace(/"/g, '&quot;')}"`)
      .join(String())

    const children = node.children.map(serialize_pure_html).join('')

    return `<${node.tag}${attrs}>${children}</${node.tag}>`
  }

  return String()
}

export const ssr_static_plugin: LoweringPlugin = {
  name: 'ssr-static',
  rules: [
    {
      name: 'pure-static-html',
      priority: 200,
      step: pipe(
        guard((n): n is DesugaringNode => is_purely_static(n)),
        (node, ctx: LoweringContext): RegId => {
          const html = serialize_pure_html(node)
          const dst = ctx.subprogram.alloc_reg()

          // Для SSR или статического встраивания: используем CREATE_STATIC_TEXT / EMIT_HTML
          ctx.subprogram.emit_mount({ op: 'CREATE_STATIC_TEXT', dst, text: html })
          return attach_register(dst, ctx)
        }
      ),
    },
  ],
}
