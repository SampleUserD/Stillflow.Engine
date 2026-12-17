export type EmitFunction = (emitter: CodeEmitter) => void
export type Chunk = string | number | boolean | EmitFunction | CodeEmitter | Chunk[]

export class CodeEmitter {
  private static TAB = '  '

  private _buffer: string[] = []
  private _level: number = 0

  public line(code: string): this {
    if (code) {
      this._buffer.push(CodeEmitter.TAB.repeat(this._level) + code)
    }

    return this
  }

  // В CodeEmitter:
  public indented(body: EmitFunction): this {
    this._level++

    body(this)

    this._level--

    return this
  }

  public block(header: string, body: EmitFunction, suffix: string = String()): this {
    this.line(`${header} {`)
    this._level++

    body(this)

    this._level--
    this.line(`}${suffix}`)

    return this
  }

  public fun(name: string, params: string[], body: EmitFunction): this {
    return this.block(`function ${name}(${params.join(', ')})`, body)
  }

  public arrow(params: string[], body: EmitFunction, suffix = ';'): this {
    return this.block(`(${params.join(', ')}) =>`, body, suffix)
  }

  public iife(body: EmitFunction, suffix: string = ';'): this {
    return this.block(`(() => `, body, `)()${suffix}`)
  }

  public declaration(kind: 'let' | 'const', items: Array<[name: string, initializer?: string]>): this {
    const parts = items.map(([name, init]) => (init !== undefined ? `${name} = ${init}` : name))

    this.line(`${kind} ${parts.join(', ')};`)

    return this
  }

  public if(condition: string, then_body: EmitFunction, else_body?: EmitFunction): this {
    this.line(`if (${condition}) {`)
    this._level++

    then_body(this)

    this._level--

    if (else_body) {
      this.line('} else {')
      this._level++

      else_body(this)

      this._level--
    }

    this.line('}')

    return this
  }

  public guarded_if(variable: string, mask: number, body: EmitFunction): this {
    if (mask === 0) {
      body(this)

      return this
    }

    if (mask === -1) {
      body(this)

      return this
    }

    return this.if(`${variable} & ${mask}`, body)
  }

  public for_range(variable: string, start: string, end: string, body: EmitFunction): this {
    return this.block(`for (let ${variable} = ${start}; ${variable} < ${end}; ${variable}++)`, body)
  }

  public object(build: (object: ObjectEmitter) => void, prefix = String(), suffix = ';'): this {
    const builder = new ObjectEmitter(this)

    this.line(`${prefix}{`)
    this._level++

    build(builder)
    builder.flush()

    this._level--
    this.line(`}${suffix}`)

    return this
  }

  public embed(sub: CodeEmitter): this {
    for (const l of sub._buffer) {
      this.line(l)
    }

    return this
  }

  public toString(): string {
    return this._buffer.join('\n')
  }

  public get isEmpty(): boolean {
    return this._buffer.length === 0
  }
}

export class ObjectEmitter {
  private _entries: Array<(is_last: boolean) => void> = []

  public constructor(private _emitter: CodeEmitter) { }

  public shorthand(name: string): this {
    this._entries.push(isLast => this._emitter.line(`${name}${isLast ? String() : ','}`))

    return this
  }

  public property(key: string, expr: string | number | boolean): this {
    this._entries.push(isLast => this._emitter.line(`${key}: ${expr}${isLast ? String() : ','}`))

    return this
  }

  public method(name: string, params: string[], body: EmitFunction): this {
    this._entries.push(isLast => this._emitter.block(`${name}(${params.join(', ')})`, body, isLast ? String() : ','))

    return this
  }

  public flush(): void {
    for (let i = 0; i < this._entries.length; i++) {
      this._entries[i](i === this._entries.length - 1)
    }
  }
}