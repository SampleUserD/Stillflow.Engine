export type {
  VMTarget as Target,
  VMChunk as Chunk,
} from "@/stillflow-compiler/abstracts/vm.target"

export type { VMStillflowOptions as Options } from "@/stillflow-compiler/abstracts/vm.options"

export { pack_opcode, unpack_local, unpack_target } from "@/stillflow-compiler/abstracts/vm.instruction"