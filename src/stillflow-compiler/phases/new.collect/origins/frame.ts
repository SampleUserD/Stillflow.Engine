export class Frame {
  public constructor(
    public readonly locals: ReadonlySet<string>,
    public readonly ancestors: readonly string[] = [],
    public readonly depth_in_control_flow: number = 0,
    public readonly active_for_id: number | null = null) { }

  public enter_for(for_id: number): Frame {
    const frame = new Frame(new Set([...this.locals, '$it', '$index']), this.ancestors, this.depth_in_control_flow, for_id)

    return frame
  }

  public with_locals(names: Iterable<string>): Frame {
    const next = new Set(this.locals)

    for (const name of names) {
      next.add(name)
    }

    return new Frame(next, this.ancestors, this.depth_in_control_flow, this.active_for_id)
  }

  public enter_component(name: string): Frame {
    return new Frame(this.locals, [...this.ancestors, name], this.depth_in_control_flow, this.active_for_id)
  }

  public enter_control_flow(extras: Iterable<string> = []): Frame {
    const next = new Set(this.locals)

    for (const name of extras) {
      next.add(name)
    }

    return new Frame(next, this.ancestors, this.depth_in_control_flow + 1, this.active_for_id)
  }

  public static empty(): Frame {
    return new Frame(new Set(), [], 0, null)
  }
}