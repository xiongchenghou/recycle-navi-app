import { useEffect, useState } from 'react';
import { customerApi, type PlateCombo } from '../api/customers';

/**
 * 車牌詳細の窓の「この車番は以前こう登記した」と「この地域でよく使う分類番号」（裁定 297・大王 2026-11-19「B 一键整套」）。
 *
 * <p>どちらも<b>押して初めて欄に入る／点を付けるだけ</b>の参考。取れなければ何も足さない（窓の他の物は普段どおり動く）。
 * 開単の頁は一日中開いたままなので、控えは {@link TTL_MS} で古くする（usePlateSuggestions と同じ考え）。</p>
 */
const TTL_MS = 5 * 60 * 1000;
const comboCache = new Map<string, { at: number; data: PlateCombo[] }>();
const regionCache = new Map<string, { at: number; data: string[] }>();

/** 試験用 */
export function __clearPlateComboCache(): void { comboCache.clear(); regionCache.clear(); }

export type PlateComboState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; combos: PlateCombo[] };

/** plateNo が 1〜4 桁の数字でなければ idle（行は出すが「車番を入れると出ます」） */
export function usePlateCombos(plateNo: string | undefined, enabled: boolean): PlateComboState {
  const no = (plateNo ?? '').trim();
  const valid = enabled && /^[0-9]{1,4}$/.test(no);
  const hit = valid ? comboCache.get(no) : undefined;
  const [state, setState] = useState<PlateComboState>(() =>
    !valid ? { status: 'idle' } : hit ? { status: 'ready', combos: hit.data } : { status: 'loading' });
  useEffect(() => {
    if (!valid) { setState({ status: 'idle' }); return; }
    const cached = comboCache.get(no);
    if (cached) setState({ status: 'ready', combos: cached.data });
    else setState({ status: 'loading' });
    if (cached && Date.now() - cached.at < TTL_MS) return;
    let alive = true;
    Promise.resolve().then(() => customerApi.getPlateCombos(no))
      .then((response) => {
        const data = Array.isArray(response?.data) ? response.data.filter(isCombo) : [];
        comboCache.set(no, { at: Date.now(), data });
        if (alive) setState({ status: 'ready', combos: data });
      })
      .catch(() => { if (alive && !cached) setState({ status: 'failed' }); });
    return () => { alive = false; };
  }, [no, valid]);
  return state;
}

/** その地域でよく使う分類番号。地域が空・取れないときは空 */
export function useRegionClasses(region: string | undefined): string[] {
  const r = (region ?? '').trim();
  const [classes, setClasses] = useState<string[]>(() => (r ? regionCache.get(r)?.data ?? [] : []));
  useEffect(() => {
    if (!r) { setClasses([]); return; }
    const cached = regionCache.get(r);
    setClasses(cached?.data ?? []);
    if (cached && Date.now() - cached.at < TTL_MS) return;
    let alive = true;
    Promise.resolve().then(() => customerApi.getPlateRegionClasses(r))
      .then((response) => {
        const data = Array.isArray(response?.data) ? response.data.filter((v): v is string => typeof v === 'string') : [];
        regionCache.set(r, { at: Date.now(), data });
        if (alive) setClasses(data);
      })
      .catch(() => { /* 点を付けないだけ */ });
    return () => { alive = false; };
  }, [r]);
  return classes;
}

function isCombo(value: unknown): value is PlateCombo {
  const c = value as PlateCombo | null;
  return !!c && typeof c.region === 'string' && typeof c.plateClass === 'string' && typeof c.kana === 'string'
    && !!c.region && !!c.plateClass && !!c.kana;
}
