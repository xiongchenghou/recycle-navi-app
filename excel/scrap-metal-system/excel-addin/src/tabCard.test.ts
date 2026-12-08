import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cardFromDraft } from './tabs';
import { newDraft } from './model';

const src = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');

describe('開き直した・面板から開いた標签でも客の札が出る（草稿 LMK4hXtT・11-19 実機で消えていた）', () => {
  it('客がいれば名前と車牌詳細で札を作る', () => {
    const d = { ...newDraft('t'), customerId: 7, customerName: '山田 商店', plateRegion: '品川', plateClass: '500', plateKana: 'あ' };
    expect(cardFromDraft(d)).toEqual({ name: '山田 商店 様', sub: '品川 500 あ' });
  });
  it('客がいなければ札なし（名前だけ打った新客も）', () => {
    expect(cardFromDraft({ ...newDraft('t'), customerName: '新しい人' })).toBeNull();
  });
  it('loadTab: 札が残っていない標签は draft から作り直す', () => {
    const body = src.slice(src.indexOf('function loadTab()'), src.indexOf('function switchTab('));
    expect(body).toMatch(/cardFromDraft\(draft\)/);
  });
  it('5 枚戻した時も loadTab を通す（renderAll だけだと札が出ない）', () => {
    const body = src.slice(src.indexOf('function restoreTabs('), src.indexOf('const draftsNow'));
    expect(body).toMatch(/kept\.length >= MAX_TABS\) \{ active = 0; loadTab\(\);/);
  });
});
