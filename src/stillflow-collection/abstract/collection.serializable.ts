export interface SerializableCollection<T> {
  serialize<R = T>(map: (item: T) => R): R[]
  deserialize(items: T[]): void
}
