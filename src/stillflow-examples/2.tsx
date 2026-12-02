import { runtime } from '@stillflow/engine'

const { $ } = runtime

const patch = $(<div>Hello!</div>)(document.body)

patch()