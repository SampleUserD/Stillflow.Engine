import { Serialized } from "@/stillflow-serialize/serialized"

export function serialize<T>(value: T): Serialized<T> {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value as Serialized<T>
  }

  const any_value = value as any

  if (typeof any_value.serialize === 'function') {
    return any_value.serialize((item: unknown) => serialize(item))
  }

  if (value instanceof Map) {
    const out: Record<string, unknown> = {}

    for (const [key, item] of value.entries()) {
      if (typeof item !== 'function') {
        out[String(key)] = serialize(item)
      }
    }

    return out as Serialized<T>
  }

  if (Array.isArray(value)) {
    return value.map(serialize) as Serialized<T>
  }

  const dto: Record<string, unknown> = {}

  for (const key of Object.keys(value)) {
    const field = (value as typeof dto)[key]

    if (typeof field !== 'function') {
      dto[key] = serialize(field)
    }
  }

  return dto as Serialized<T>
}