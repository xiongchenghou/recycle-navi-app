import { describe, it, expect } from 'vitest';
import { saveProducts, loadProducts, stampSync, offlineNote, clockLabel, cutOff, keptGetKey, keepGet, recallGet } from './pickerCache';

function ls() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } as unknown as Storage;
}
const at = (s: string) => new Date(s).getTime();

describe('商品選択の断網用の写し', () => {
  it('品目を取れたら写しを残し、断網で読み戻せる', () => {
    const s = ls();
    saveProducts(s, [{ id: 1, name: '銅A', unitPrice: 2070 }] as any, at('2026-11-18T14:05:00'));
    expect(loadProducts<{ name: string }>(s)?.list[0].name).toBe('銅A');
    expect(loadProducts(s)?.at).toBe(at('2026-11-18T14:05:00'));
  });
  it('写しが無い・壊れていれば null（空の札を「最新」と言わない）', () => {
    const s = ls();
    expect(loadProducts(s)).toBeNull();
    s.setItem('xl.pickerProducts', '{oops');
    expect(loadProducts(s)).toBeNull();
  });
  it('時刻の書き方: 今日なら「14:05」、別の日なら「11/17 14:05」', () => {
    expect(clockLabel(at('2026-11-18T14:05:00'), at('2026-11-18T16:00:00'))).toBe('14:05');
    expect(clockLabel(at('2026-11-17T09:03:00'), at('2026-11-18T16:00:00'))).toBe('11/17 09:03');
  });
  it('断網の一言は、品目と並び（模板）のうち古い方の時刻で言う（新しく見せない）', () => {
    const s = ls();
    stampSync(s, 'products', at('2026-11-18T14:05:00'));
    stampSync(s, 'templates', at('2026-11-18T13:40:00'));
    expect(offlineNote(s, at('2026-11-18T16:00:00'))).toBe('ネットにつながりません。13:40 の内容（品目・価格・並び）で表示しています');
  });
  it('一度も取れていなければ、そう言う（「○時の内容」と嘘を言わない）', () => {
    expect(offlineNote(ls(), at('2026-11-18T16:00:00'))).toBe('ネットにつながりません。この本機にはまだ品目の写しがありません');
  });
  it('模板の時刻が無くても品目の時刻で言う', () => {
    const s = ls();
    stampSync(s, 'products', at('2026-11-18T14:05:00'));
    expect(offlineNote(s, at('2026-11-18T16:00:00'))).toBe('ネットにつながりません。14:05 の内容（品目・価格・並び）で表示しています');
  });
});

describe('cutOff（断網の見分け・sync.ts の unreachable と同じ口径）', () => {
  it('応答なし・本機の小服務や関所の 502/503/504 は「つながらない」', () => {
    expect(cutOff({})).toBe(true);
    expect(cutOff({ response: undefined })).toBe(true);
    for (const status of [502, 503, 504]) expect(cutOff({ response: { status } })).toBe(true);
  });
  it('後端が答えた 401/404/409/500 は断網ではない（写しに逃げない）', () => {
    for (const status of [401, 404, 409, 500]) expect(cutOff({ response: { status } })).toBe(false);
  });
});

describe('分類・★の写し（断網でも並びを 16:42 のままにする）', () => {
  it('写すのは GET の分類と★だけ。品目・模板・書き込みは対象外', () => {
    expect(keptGetKey('get', '/product-categories')).toBe('xl.pickerGet./product-categories');
    expect(keptGetKey('GET', '/favorites/5')).toBe('xl.pickerGet./favorites/5');
    expect(keptGetKey('get', '/favorites/5?limit=100')).toBe('xl.pickerGet./favorites/5');
    expect(keptGetKey('post', '/favorites/5/toggle/3')).toBeNull();
    expect(keptGetKey('get', '/favorites/5/toggle/3')).toBeNull();
    expect(keptGetKey('post', '/product-categories')).toBeNull();
    expect(keptGetKey('get', '/products')).toBeNull();
    expect(keptGetKey('get', '/product-selector-templates')).toBeNull();
    expect(keptGetKey('get', undefined)).toBeNull();
  });
  it('取れた応答を残し、断網で読み戻す。無ければ null', () => {
    const s = ls();
    expect(recallGet(s, 'get', '/product-categories')).toBeNull();
    keepGet(s, 'get', '/product-categories', [{ id: 2, name: '雑品類' }]);
    expect(recallGet(s, 'get', '/product-categories')).toEqual([{ id: 2, name: '雑品類' }]);
    keepGet(s, 'get', '/products', [{ id: 1 }]);
    expect(recallGet(s, 'get', '/products')).toBeNull();
  });
});
