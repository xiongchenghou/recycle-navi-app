// @vitest-environment jsdom
//
// 大王 2026-10-21「不同语言的时候，商品也是不同语言的」：品名だけでなく品目選びの分類（鉄類・銅類…）もその言語で出す。
// 送る値（productId・分類の原文）は変えない —— 見せ方だけ。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FieldProductSheet } from './FieldSheets';
import { FIELD_COPY } from './fieldCopy';
import { categoryLabel } from './fieldDataI18n';
import type { FieldCatalogItem } from './fieldPort';

afterEach(cleanup);

const item = (id: string, name: string, category: string, nameVi: string | null): FieldCatalogItem =>
  ({ id, name, nameVi, nameEn: null, nameZh: null, category, unit: 'kg', defaultDustRate: '0', defaultDeduction: null }) as FieldCatalogItem;

describe('分類の言い換え', () => {
  it('日本語の画面は原文のまま・他の言語は訳・表に無い分類は原文', () => {
    expect(categoryLabel('ja', '銅類')).toBe('銅類');
    expect(categoryLabel('vi', '銅類')).toBe('Đồng');
    expect(categoryLabel('en', '鉄類')).toBe('Iron');
    expect(categoryLabel('zh', 'ステンレス')).toBe('不锈钢');
    expect(categoryLabel('vi', '未知の分類')).toBe('未知の分類');
  });

  it('いま使っている 12 分類はどれも 3 言語とも訳がある', () => {
    for (const c of ['鉄類', '銅類', 'アルミ', '線類', '真鍮類', '砲金類', 'ステンレス', 'モーター', 'バッテリー', 'パイプ管類', '雑品類', 'タイヤ']) {
      for (const lang of ['en', 'vi', 'zh'] as const) expect(categoryLabel(lang, c), `${lang}:${c}`).not.toBe(c);
    }
  });

  it('越南語の品目選び：大分類も越南語、品名は訳＋小さく日本語（首頁の分類→一覧）', () => {
    const catalog = [item('1', 'ピカ銅', '銅類', 'Đồng sáng'), item('2', '鉄くず', '鉄類', 'Sắt vụn')];
    render(<FieldProductSheet catalog={catalog} categories={null} lang="vi" copy={FIELD_COPY.vi} currentId="1" canRemove rowNo={1} usual={{ kind: 'shop', tiles: [] }}
      onPick={vi.fn()} onRemove={vi.fn()} onCancel={vi.fn()} />);
    fireEvent.click(screen.getByTestId('field-usual-all')); // 手袋版 ③: 大分類は「全部の品目」の中
    expect(screen.queryByText('銅類')).toBeNull();
    expect(screen.queryByText('鉄類')).toBeNull();
    expect(screen.getByText('Sắt')).toBeTruthy();
    fireEvent.click(screen.getByText('Đồng'));
    expect(screen.getByText('Đồng sáng')).toBeTruthy();
    expect(screen.getByText('ピカ銅')).toBeTruthy();
  });
});

describe('長い訳名でも日本語の小字が切れない', () => {
  it('品目の釦は高さを決め打ちせず、切り取らない（10-21 DT3 英語「Copper C (with attachments)」が 3 行で切れた・162 の一覧でも守る）', () => {
    const css = readFileSync(resolve(__dirname, 'field.css'), 'utf8');
    for (const sel of ['.fm-pklist .items>button', '.fm-ugrid>button']) { // 手袋版 ③: いつもの は 12 枡（.fm-ugrid）
      const btn = css.match(new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\{([^}]*)\\}`))?.[1] ?? '';
      expect(btn, sel).not.toBe('');
      expect(btn, sel).not.toMatch(/(^|;)(max-)?height:/);
      expect(btn, sel).not.toContain('overflow:hidden');
    }
    // 一覧の段は中身より低くならない（minmax の下限・上限なし）
    expect(css).toMatch(/\.fm-pklist \.items\{[^}]*grid-auto-rows:minmax\(96px,auto\)/);
  });
});

// 裁定 278〔仮番〕・D v2 場面 10: 全画面で明細が隠れても、どの車の品名を選んでいるかを頭で見失わない
describe('品目選びの頭に車番', () => {
  const catalog = [item('1', 'ピカ銅', '銅類', null)];
  const open = (vehicle?: string) => render(<FieldProductSheet catalog={catalog} categories={null} lang="ja" copy={FIELD_COPY.ja} currentId={null} canRemove rowNo={3} usual={{ kind: 'shop', tiles: [] }}
    onPick={vi.fn()} onRemove={vi.fn()} onCancel={vi.fn()} vehicle={vehicle} />);
  it('首頁の見出しは「9997 ・ 品目を選ぶ」（1 行・折り返さない）・N 行目の札は今までどおり', () => {
    open('9997');
    const t = screen.getByTestId('field-pick-title');
    expect(t.textContent).toBe('9997 ・ 品目を選ぶ');
    expect(t.style.whiteSpace).toBe('nowrap');
    expect(screen.getByTestId('field-pick-row').textContent).toBe('3 行目　いま まだ');
  });
  it('「全部の品目」へ入ると見出しが替わるので、車番は N 行目の札の先へ', () => {
    open('9997');
    fireEvent.click(screen.getByTestId('field-usual-all'));
    expect(screen.getByTestId('field-pick-row').textContent).toBe('9997 ・ 3 行目　いま まだ');
  });
  it('車番を渡さなければ今までどおり', () => {
    open();
    expect(screen.getByTestId('field-pick-title').textContent).toBe('品目を選ぶ');
  });
});
