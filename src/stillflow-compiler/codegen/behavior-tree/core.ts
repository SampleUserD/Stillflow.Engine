export type BtStatus = 'SUCCESS' | 'FAILURE'

export type BtNode<Ctx> = (ctx: Ctx) => BtStatus

export function selector<Ctx>(...children: readonly BtNode<Ctx>[]): BtNode<Ctx> {
  return (ctx) => {
    for (const child of children) {
      if (child(ctx) === 'SUCCESS') {
        return 'SUCCESS'
      }
    }

    return 'FAILURE'
  }
}

export function sequence<Ctx>(...children: readonly BtNode<Ctx>[]): BtNode<Ctx> {
  return (ctx) => {
    for (const child of children) {
      if (child(ctx) === 'FAILURE') {
        return 'FAILURE'
      }
    }

    return 'SUCCESS'
  }
}

export function leaf<Ctx>(guard: (ctx: Ctx) => boolean, action: (ctx: Ctx) => void): BtNode<Ctx> {
  return (ctx) => {
    if (!guard(ctx)) {
      return 'FAILURE'
    }

    action(ctx)

    return 'SUCCESS'
  }
}
