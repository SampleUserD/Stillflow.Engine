import { VMTarget } from "./vm.target"

export interface VMStillflowOptions {
  targets: Record<number | string, VMTarget>
}