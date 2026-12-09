export type {
  VMTarget as Target,
  VMChunk as Chunk,
} from "./vm.target"

export type { VMStillflowOptions as Options } from "./vm.options"

export { pack_opcode, unpack_local, unpack_target } from "./vm.instruction"