/**
 * 商品選択（iframe）の localStorage を振り分ける。Web の文件は触らず、Storage の 3 つの口だけ差し替える。
 * - auth_token / auth_operator: iframe の中のメモリだけ（面板の鍵を本機に書き残さない）
 * - それ以外（並び・お気に入り・模板の写し・言語 等）: ブックの印を前に付ける。同じ Mac で 2 本のブックを
 *   開いても設定が混ざらない（大王 11-18「本机设置按工作簿分开」・面板の xl.tabs と同じ考え方）
 * Web の源码は localStorage の鍵を数えない（key()/length を使わない）ので、3 つの口だけで足りる。
 */
const MEM = new Set(['auth_token', 'auth_operator']);

/** ブックの印（面板の端末ID）。空＝分からない＝前の共用の鍵 */
export function bookPrefix(book: string): string {
  return book ? `xl.wb.${book.replace(/[^\w.-]/g, '_')}:` : '';
}

const METHODS = ['getItem', 'setItem', 'removeItem'] as const;

/** getItem 等の方法を持っている入れ物（偽物ならその物自身・本物の Storage なら Storage.prototype） */
function holder(ls: Storage): object {
  for (let o: object | null = ls; o; o = Object.getPrototypeOf(o)) {
    if (typeof Object.getOwnPropertyDescriptor(o, 'getItem')?.value === 'function') return o;
  }
  return ls;
}

/**
 * 本物のブラウザの Storage は「名前付きプロパティ」を持つので、defineProperty(localStorage, 'getItem', …) は
 * 方法を差し替えず 'getItem' という名前のデータを保存するだけ（11-18 実機: 差し替えが一度も効いておらず、
 * 選品窓の本機設定は 2 本のブックで共用・auth_token も本機に書かれていた）。
 * そこで方法を持つ原型の側を包み、この 1 つの localStorage から呼ばれたときだけ振り分ける（sessionStorage 等はそのまま）。
 */
export function scopeStorage(ls: Storage, book: string): void {
  const pre = bookPrefix(book);
  const mem = new Map<string, string>();
  const h = holder(ls) as Record<(typeof METHODS)[number], (...a: string[]) => unknown>;
  const onSelf = h === (ls as unknown);
  const orig = { getItem: h.getItem, setItem: h.setItem, removeItem: h.removeItem };
  const get = (k: string) => orig.getItem.call(ls, k) as string | null;
  const set = (k: string, v: string) => void orig.setItem.call(ls, k, v);
  const del = (k: string) => void orig.removeItem.call(ls, k);
  // 前の版が残した 3 件（中身は関数の文字列）を片付ける
  if (!onSelf) for (const m of METHODS) del(m);
  // 前の版が本機に書いてしまった鍵も消す（今は iframe のメモリだけに持つ）
  for (const k of MEM) del(k);
  const scoped = {
    getItem: (k: string) => (MEM.has(k) ? mem.get(k) ?? null : get(pre + k)),
    setItem: (k: string, v: string) => (MEM.has(k) ? void mem.set(k, String(v)) : set(pre + k, v)),
    removeItem: (k: string) => (MEM.has(k) ? void mem.delete(k) : del(pre + k)),
  };
  if (onSelf) {
    Object.defineProperties(ls, Object.fromEntries(METHODS.map((m) => [m, { configurable: true, writable: true, value: scoped[m] }])));
    return;
  }
  for (const m of METHODS) {
    const base = orig[m];
    Object.defineProperty(h, m, {
      configurable: true, writable: true, enumerable: true,
      value: function (this: unknown, ...a: string[]) {
        return this === ls ? (scoped[m] as (...x: string[]) => unknown)(...a) : base.apply(this, a);
      },
    });
  }
}
