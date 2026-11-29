import { Serialized } from "@/stillflow-serialize/serialized"

export function deserialize<T>(target: T, snapshot: Serialized<T>): T {
  if (snapshot === null || typeof snapshot !== 'object' || target === null || typeof target !== 'object') {
    return snapshot as T
  }

  const any_target = target as any

  if (typeof any_target.deserialize === 'function') {
    any_target.deserialize(snapshot)
    return target
  }

  if (target instanceof Map) {
    if (!Array.isArray(snapshot)) {
      for (const [key, incoming] of Object.entries(snapshot)) {
        const current = target.get(key)

        if (current !== null) {
          if (typeof current === 'object') {
            deserialize(current, incoming as any)
          } else {
            target.set(key, incoming)
          }
        } else {
          target.set(key, incoming)
        }
      }

      return target
    }
  }

  if (Array.isArray(target)) {
    if (Array.isArray(snapshot)) {
      target.length = 0
      target.push(...snapshot)

      return target
    }
  }

  for (const key of Object.keys(snapshot)) {
    const incoming = (snapshot as Record<string, unknown>)[key]
    const current = (target as Record<string, unknown>)[key]

    if (current !== null) {
      if (typeof current === 'object') {
        deserialize(current, incoming as any)
      } else {
        (target as Record<string, unknown>)[key] = incoming
      }
    } else {
      (target as Record<string, unknown>)[key] = incoming
    }
  }

  return target
}