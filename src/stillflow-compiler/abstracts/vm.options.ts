import { VMTarget } from "@/stillflow-compiler/abstracts/vm.target"

export interface VMStillflowOptions {
  targets: Record<number, VMTarget>
}