/**
 * vitest の共通セットアップ。
 *
 * jsdom 30 + vitest 4 の組み合わせでは `window.localStorage` が undefined（frontend/ も
 * App.cashRoutes.test.tsx で同じ穴を手当てしている）。地域の手癖・言語の記憶が localStorage に
 * 居るので、無ければメモリ上の Storage を差す。本番のブラウザには影響しない。
 */
function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
  } as Storage;
}

const g = globalThis as typeof globalThis & { localStorage?: Storage; window?: Window & typeof globalThis };
if (typeof g.localStorage === 'undefined' || g.localStorage === null) {
  const storage = memoryStorage();
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  if (typeof g.window !== 'undefined' && typeof g.window.localStorage === 'undefined') {
    Object.defineProperty(g.window, 'localStorage', { value: storage, configurable: true, writable: true });
  }
}
