/**
 * A persistent map: a small layer of new entries on top of a parent map.
 * Extending an environment adds one layer instead of copying every binding,
 * so environments stay cheap to extend and old ones stay valid (the UI can
 * show the environment at any step).
 */
export class ScopedMap<K, V> implements ReadonlyMap<K, V> {
  private readonly own: ReadonlyMap<K, V>;
  private readonly parent: ReadonlyMap<K, V> | null;
  private readonly depth: number;
  private flat: Map<K, V> | null = null;

  private constructor(own: ReadonlyMap<K, V>, parent: ReadonlyMap<K, V> | null, depth: number) {
    this.own = own;
    this.parent = parent;
    this.depth = depth;
  }

  /** `base` extended with `entries` (later entries shadow earlier ones and the base). */
  static extend<K, V>(
    base: ReadonlyMap<K, V>,
    entries: Iterable<readonly [K, V]>,
  ): ReadonlyMap<K, V> {
    const own = new Map<K, V>();
    for (const [k, v] of entries) own.set(k, v);
    if (own.size === 0) return base;
    if (base.size === 0) return own;
    const depth = base instanceof ScopedMap ? base.depth + 1 : 1;
    // Flatten long chains so lookups stay fast.
    if (depth > 32) {
      const merged = new Map(base);
      for (const [k, v] of own) merged.set(k, v);
      return merged;
    }
    return new ScopedMap(own, base, depth);
  }

  get(key: K): V | undefined {
    const v = this.own.get(key);
    if (v !== undefined || this.own.has(key)) return v;
    return this.parent?.get(key);
  }

  has(key: K): boolean {
    return this.own.has(key) || (this.parent?.has(key) ?? false);
  }

  private materialize(): Map<K, V> {
    if (this.flat === null) {
      const m = new Map<K, V>(this.parent ?? []);
      for (const [k, v] of this.own) m.set(k, v);
      this.flat = m;
    }
    return this.flat;
  }

  get size(): number {
    return this.materialize().size;
  }

  forEach(cb: (value: V, key: K, map: ReadonlyMap<K, V>) => void, thisArg?: unknown): void {
    this.materialize().forEach((v, k) => cb.call(thisArg, v, k, this));
  }

  entries(): MapIterator<[K, V]> {
    return this.materialize().entries();
  }

  keys(): MapIterator<K> {
    return this.materialize().keys();
  }

  values(): MapIterator<V> {
    return this.materialize().values();
  }

  [Symbol.iterator](): MapIterator<[K, V]> {
    return this.entries();
  }
}
