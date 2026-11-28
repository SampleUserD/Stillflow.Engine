import { StillflowNode } from "@/stillflow-vite/vm-compiler/nodes"

export class SymbolScope {
  private _locals = new Set<string>()
  private _uses = new Set<string>()

  public constructor(public readonly parent: SymbolScope | null = null) { }

  public declare(name: string): void {
    this._locals.add(name)
  }

  public has_own(name: string): boolean {
    return this._locals.has(name)
  }

  public is_captured(name: string): boolean {
    if (this._locals.has(name)) {
      return false
    }

    if (this.parent === null || this.parent.parent === null) {
      return false
    }

    if (this.parent.has_own(name)) {
      return true
    }

    return this.parent.is_captured(name)
  }

  public mark_used(name: string): boolean {
    if (this._locals.has(name)) {
      this._uses.add(name)
      return true
    }

    if (this.parent !== null) {
      return this.parent.mark_used(name)
    }

    return false
  }

  public is_used(name: string): boolean {
    return this._uses.has(name)
  }

  public has(name: string): boolean {
    if (this._locals.has(name)) {
      return true
    }

    if (this.parent !== null) {
      return this.parent.has(name)
    }

    return false
  }
}

export function resolve_scopes(node: StillflowNode, scope: SymbolScope): Set<string> {
  const captures = new Set<string>()

  switch (node.kind) {
    case 'Expression': {
      for (const ref of node.refs) {
        scope.mark_used(ref)

        if (scope.is_captured(ref)) {
          captures.add(ref)
        }
      }

      break
    }

    case 'Text': {
      if (typeof node.value !== 'string') {
        for (const capture of resolve_scopes(node.value, scope)) {
          captures.add(capture)
        }
      }

      break
    }

    case 'Element': {
      for (const expression of Object.values(node.dynamic_properties)) {
        for (const capture of resolve_scopes(expression, scope)) {
          captures.add(capture)
        }
      }

      for (const { handler, data } of Object.values(node.delegated_events)) {
        for (const capture of resolve_scopes(handler, scope)) {
          captures.add(capture)
        }

        for (const capture of resolve_scopes(data, scope)) {
          captures.add(capture)
        }
      }

      for (const child of node.children) {
        for (const capture of resolve_scopes(child, scope)) {
          captures.add(capture)
        }
      }

      break
    }

    case 'For': {
      for (const capture of resolve_scopes(node.select, scope)) {
        captures.add(capture)
      }

      const body_scope = new SymbolScope(scope)

      body_scope.declare(node.item_name)
      body_scope.declare(node.index_name)

      const body_captures = new Set<string>()

      for (const child of node.body) {
        const inner_captures = resolve_scopes(child, body_scope)

        for (const capture of inner_captures) {
          if (scope.is_captured(capture)) {
            captures.add(capture)
            body_captures.add(capture)
          }
        }
      }

      node.meta.scope.captures = body_captures

      return captures
    }

    case 'Call': {
      for (const expression of Object.values(node.properties)) {
        for (const capture of resolve_scopes(expression, scope)) {
          captures.add(capture)
        }
      }

      break
    }

    case 'If': {
      const locals = new SymbolScope(scope)

      for (const branch of node.branches) {
        if (branch.condition !== undefined) {
          for (const capture of resolve_scopes(branch.condition, locals)) {
            captures.add(capture)
          }
        }

        for (const child of branch.children) {
          for (const capture of resolve_scopes(child, locals)) {
            captures.add(capture)
          }
        }
      }

      break
    }
  }

  node.meta.scope.captures = captures

  return captures
}