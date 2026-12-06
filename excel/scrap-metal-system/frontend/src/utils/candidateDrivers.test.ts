import { describe, expect, it } from 'vitest';
import type { CustomerContact } from '../types';
import {
  MENU_HEIGHT, STRIP_ALL_MAX, STRIP_SHOWN, candidateDriverMenuPlacement, candidateDriverOrder, candidateDriverPanel, candidateDriverStatus, candidateDriverStrip, candidateRenameTarget,
} from './candidateDrivers';

const d = (id: number, name: string, over: Partial<CustomerContact> = {}): CustomerContact => ({
  id, customerId: 9, name, furigana: null, primary: false, createdAt: '2026-01-01T00:00:00', updatedAt: `2026-01-${String(id).padStart(2, '0')}T00:00:00`,
  ...over,
});
const visit = (date: string | null, extra: Partial<NonNullable<CustomerContact['manage']>> = {}) => ({ manage: { lastVisitDate: date, ...extra } });

describe('法人行の司機の帯（裁定 175〔仮番〕）', () => {
  const rows = [
    d(1, '架空 一郎', visit('2026-10-20')),
    d(2, '架空 二郎', visit('2026-10-31')),
    d(3, '架空 三郎', visit(null)),
    d(4, '架空 四郎', visit('2026-09-01')),
    d(5, '架空 五郎', visit(null, { hiddenAt: '2026-10-01T00:00:00' })),
    d(6, '他社 六郎', { customerId: 99, ...visit('2026-11-01') }),
  ];

  it('🔴 前回この車号の司機が先頭・残りは最近来店の順・記録なしは後ろ・しまった人と他社は出さない', () => {
    expect(candidateDriverOrder(rows, 9, 4).map(c => c.id)).toEqual([4, 2, 1, 3]);
  });
  it('前回の司機が分からなければ最近来店の順だけ', () => {
    expect(candidateDriverOrder(rows, 9, null).map(c => c.id)).toEqual([2, 1, 4, 3]);
  });
  it('前回の司機がしまわれていれば先頭に出さない（名簿に居ない人に印を付けない）', () => {
    expect(candidateDriverOrder(rows, 9, 5).map(c => c.id)).toEqual([2, 1, 4, 3]);
  });
  it('記録なし同士は最近更新の順', () => {
    const none = [d(1, 'A'), d(2, 'B'), d(3, 'C')];
    expect(candidateDriverOrder(none, 9).map(c => c.id)).toEqual([3, 2, 1]);
  });

  it(`${STRIP_ALL_MAX} 人までは全員、それより多いと ${STRIP_SHOWN} 人＋「全部 N 位」`, () => {
    const four = candidateDriverOrder(rows, 9);
    expect(candidateDriverStrip(four)).toMatchObject({ total: 4, more: false });
    expect(candidateDriverStrip(four).shown).toHaveLength(4);
    const many = [...Array(7)].map((_, i) => d(i + 1, `架空 ${i}`));
    expect(candidateDriverStrip(many)).toMatchObject({ total: 7, more: true });
    expect(candidateDriverStrip(many).shown).toHaveLength(STRIP_SHOWN);
    expect(candidateDriverStrip([])).toEqual({ shown: [], total: 0, more: false });
  });

  it('状態の札: 写し無し → 証件名違い／生年月日違い → 揃っている → 要読取', () => {
    expect(candidateDriverStatus(d(1, 'A', visit(null, { idDocumentCount: 0 })), false)).toBe('noCopy');
    expect(candidateDriverStatus(d(1, 'A', { ...visit(null, { idDocumentCount: 1 }), idNameRelation: 'DIFFERENT' }), false)).toBe('nameDiffers');
    expect(candidateDriverStatus(d(1, 'A', { ...visit(null, { idDocumentCount: 1 }), idNameRelation: 'BIRTH_MISMATCH' }), false)).toBe('birthDiffers');
    expect(candidateDriverStatus(d(1, 'A', { ...visit(null, { idDocumentCount: 2 }), counterEvidence: { frontMaterialLive: true } }), false)).toBe('ready');
    expect(candidateDriverStatus(d(1, 'A', { ...visit(null, { idDocumentCount: 2 }), counterEvidence: { frontMaterialLive: true } }), true), 'テストの回は本番の写しで「揃っている」と言わない').toBe('scan');
    expect(candidateDriverStatus(d(1, 'A', { hasIdDocument: true }), false), '旧い後端（manage なし）は写しの印で推す').toBe('scan');
  });

  it('按证件改名は略称・表記違いだけ（別人の疑いは直させない）', () => {
    expect(candidateRenameTarget(d(1, '渡邊', { idDocumentName: '渡邊 四郎', idNameRelation: 'EXPANDS' }))).toBe('渡邊 四郎');
    expect(candidateRenameTarget(d(1, '渡辺 四郎', { idDocumentName: '渡邊 四郎', idNameRelation: 'NOTATION' }))).toBe('渡邊 四郎');
    expect(candidateRenameTarget(d(1, '渡邊', { idDocumentName: '佐藤 一', idNameRelation: 'DIFFERENT' }))).toBeNull();
    expect(candidateRenameTarget(d(1, '渡邊 四郎', { idDocumentName: '渡邊 四郎', idNameRelation: 'SAME' }))).toBeNull();
  });

  it('「全部 N 位」の中: 探す・来たことがある・資料不足（件数は探す前の母数）', () => {
    const ordered = [
      d(1, '吉田 剛', { furigana: 'ヨシダ ツヨシ', birthDate: '1980-01-01', phone: '000', ...visit('2026-10-01', { idDocumentCount: 1 }) }),
      d(2, '吉川 恵', { furigana: null, ...visit(null, { idDocumentCount: 0 }) }),
      d(3, '田代 明', { furigana: 'タシロ', birthDate: '1980-01-01', phone: '000', ...visit('2026-09-01', { idDocumentCount: 1 }) }),
    ];
    expect(candidateDriverPanel(ordered, 'all', '').counts).toEqual({ all: 3, visited: 2, missing: 1 });
    expect(candidateDriverPanel(ordered, 'visited', '').items.map(c => c.id)).toEqual([1, 3]);
    expect(candidateDriverPanel(ordered, 'missing', '').items.map(c => c.id)).toEqual([2]);
    expect(candidateDriverPanel(ordered, 'all', 'よしだ').items.map(c => c.id), 'かなで当たる').toEqual([1]);
    expect(candidateDriverPanel(ordered, 'all', '吉').items.map(c => c.id)).toEqual([1, 2]);
  });

  it('「⋯」の札: 下に入れば釦の下・入らなければ上へ・右端は画面内', () => {
    expect(candidateDriverMenuPlacement({ top: 300, bottom: 350, right: 900 }, 1100, 760)).toEqual({ right: 200, top: 354 });
    expect(candidateDriverMenuPlacement({ top: 600, bottom: 650, right: 900 }, 1100, 760)).toEqual({ right: 200, bottom: 164 });
    const edge = 760 - 4 - MENU_HEIGHT;
    expect(candidateDriverMenuPlacement({ top: edge - 50, bottom: edge, right: 900 }, 1100, 760), 'ちょうど入るなら下').toHaveProperty('top', 760 - MENU_HEIGHT);
    expect(candidateDriverMenuPlacement({ top: 300, bottom: 350, right: 1200 }, 1100, 760).right, 'はみ出た釦でも札は画面内').toBe(8);
  });
});
