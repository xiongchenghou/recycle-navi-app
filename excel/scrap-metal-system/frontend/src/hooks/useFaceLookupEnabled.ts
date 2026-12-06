import { useEffect, useState } from 'react';
import { counterFaceApi } from '../api/counterFace';

/**
 * 「顔で探す」釦を出してよいか（開関・顔庫・エンジンが揃っている）。伝票タブが何枚開いていても聞くのは 1 回で、
 * 5 分たったら次に開いたタブが聞き直す（設定で開関を入れた直後でも、再読込なしで釦が出る）。
 * null＝まだ分からない（釦の席だけ空けておく）／失敗は false（押して 409 になる釦を出さない）
 */
const FRESH_MS = 5 * 60_000;
let known: { value: boolean; at: number } | null = null;
let asking: Promise<boolean> | null = null;
const listeners = new Set<(v: boolean) => void>();

function ask(): Promise<boolean> {
  asking ??= counterFaceApi.lookupEnabled()
    .then(({ data }) => data?.enabled === true)
    .catch(() => false)
    .then(value => {
      known = { value, at: Date.now() };
      asking = null;
      listeners.forEach(fn => fn(value));
      return value;
    });
  return asking;
}

export function useFaceLookupEnabled(): boolean | null {
  const [value, setValue] = useState<boolean | null>(known?.value ?? null);
  useEffect(() => {
    listeners.add(setValue);
    if (!known || Date.now() - known.at > FRESH_MS) void ask();
    else setValue(known.value);
    return () => { listeners.delete(setValue); };
  }, []);
  return value;
}

/** テスト用: 覚えている答えを捨てる */
export function resetFaceLookupEnabled(): void { known = null; asking = null; }
