import { runtime } from '@stillflow/engine'
import { Button } from './helpers/button'

export * from './helpers/button'

const { $ } = runtime

function AnotherView(t: number) {
  let c = 0

  return (
    <let c={20}>
      <span>{t * c}</span>
    </let>
  )
}

export function LetTestView(t: number) {
  let x = 0, y = 0, z = 0, m = 0

  return (
    <let x={t} y={50} z={<AnotherView t={y + y} />}>
      <let m={500}>
        <Button text="Hello!" />
        <div>{x} + {y} + {m} = {x + y + m}</div>
        {z} + {m} = {m + 200}
      </let>
    </let>
  )
}

const patch = $(<LetTestView t={10} />)(document.body)

patch()