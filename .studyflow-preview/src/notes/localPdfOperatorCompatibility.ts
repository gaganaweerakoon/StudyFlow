// PDF.js 5.6.205 uses Map#getOrInsertComputed for the page's operator cache.
// Older Chromium/WebView versions may read plain text but cannot inspect
// mapped glyphs or image-only pages without it. Install only on PDF open.
export function ensureLocalPdfOperatorCompatibility(): void {
  if (typeof (Promise as unknown as { try?: unknown }).try !== 'function') {
    Object.defineProperty(Promise, 'try', {
      configurable: true,
      enumerable: false,
      writable: true,
      value: function promiseTry<T, Args extends unknown[]>(
        this: PromiseConstructor,
        fn: (...args: Args) => T | PromiseLike<T>,
        ...args: Args
      ): Promise<T> {
        return new this<T>((resolve) => {
          resolve(fn(...args));
        });
      },
    });
  }
  if (typeof Object.getOwnPropertyDescriptor(Map.prototype, 'getOrInsertComputed')?.value === 'function') return;
  const {has, get, set} = Map.prototype;
  Object.defineProperty(Map.prototype, 'getOrInsertComputed', {
    configurable: true,
    enumerable: false,
    writable: true,
    value: function getOrInsertComputed(this: Map<unknown,unknown>, key: unknown, compute: (key: unknown) => unknown): unknown {
      // Use the built-ins even when a subclass overrides has/get/set.
      const present = has.call(this, key);
      if (typeof compute !== 'function') throw new TypeError('Map callback must be callable');
      if (present) return get.call(this, key);
      // Canonicalize -0 even for the callback. If it inserts the key
      // reentrantly, the outer computed value still takes precedence.
      const canonicalKey = Object.is(key, -0) ? 0 : key;
      const result = Reflect.apply(compute, undefined, [canonicalKey]);
      set.call(this, canonicalKey, result);
      return result;
    },
  });
}
