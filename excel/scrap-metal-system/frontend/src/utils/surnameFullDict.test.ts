import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  buildSurnameIndex,
  searchSurnameIndex,
  loadFullSurnameDict,
  isFullSurnameDictReady,
  searchFullSurnames,
  __resetFullSurnameDictForTest,
} from './surnameFullDict';

// 実物の辞書(6MB)は使わない — 小さな固定フィクスチャで索引の正しさだけを見る。
const FIXTURE = [
  '# header line 1 — must be skipped',
  '# header line 2 — must be skipped',
  '',
  'a\t阿\tあ',
  'du\t渡\tと',
  'dubian\t渡辺\tわたなべ',
  'dubianzi\t渡辺子\tわたなべこ',
  'dubu\t渡部\tわたべ',
  'zetian\t沢田\tさわた',
  'zongtian\t重田\tえだ',
].join('\n');

const kanjiOf = (xs: ReturnType<typeof searchSurnameIndex>) => xs.map((x) => x.kanji);

describe('buildSurnameIndex', () => {
  it('# ヘッダ行と空行を飛ばし、データ行だけを数える', () => {
    const ix = buildSurnameIndex(FIXTURE);
    expect(ix.starts.length).toBe(7); // a, du, dubian, dubianzi, dubu, zetian, zongtian
  });
});

describe('searchSurnameIndex — 前方一致・完全一致優先', () => {
  const ix = buildSurnameIndex(FIXTURE);

  it('完全一致が前方一致より先', () => {
    const out = kanjiOf(searchSurnameIndex(ix, 'dubian', 10));
    expect(out[0]).toBe('渡辺');
    expect(out).toContain('渡辺子');
  });

  it('前方一致は key の短い順', () => {
    const out = kanjiOf(searchSurnameIndex(ix, 'du', 10));
    // du(完全一致:渡) → dubian(4文字前方一致) → dubianzi/dubu(順不同はkanji長で決まる)
    expect(out[0]).toBe('渡');
    expect(out.slice(1)).toEqual(expect.arrayContaining(['渡辺', '渡部', '渡辺子']));
  });

  it('無関係な前方一致は含まない(zetian は du の前方一致ではない)', () => {
    const out = kanjiOf(searchSurnameIndex(ix, 'du', 10));
    expect(out).not.toContain('沢田');
  });

  it('範囲外(存在しない前方一致)は空', () => {
    expect(searchSurnameIndex(ix, 'zzzz', 10)).toEqual([]);
  });

  it('範囲の先頭・末尾境界でも正しく引ける', () => {
    expect(kanjiOf(searchSurnameIndex(ix, 'a', 10))).toEqual(['阿']);
    expect(kanjiOf(searchSurnameIndex(ix, 'zongtian', 10))).toEqual(['重田']);
  });

  it('max で打ち切る', () => {
    const out = searchSurnameIndex(ix, 'du', 2);
    expect(out.length).toBe(2);
  });
});

describe('loadFullSurnameDict — 遅延読み込みの単例', () => {
  beforeEach(() => {
    __resetFullSurnameDictForTest();
  });

  it('成功: 読み込み後に isFullSurnameDictReady が true になる', async () => {
    const importer = vi.fn().mockResolvedValue({ default: FIXTURE });
    const ok = await loadFullSurnameDict(importer);
    expect(ok).toBe(true);
    expect(isFullSurnameDictReady()).toBe(true);
    expect(importer).toHaveBeenCalledTimes(1);
  });

  it('二重に呼んでも import は1回だけ(単例)', async () => {
    const importer = vi.fn().mockResolvedValue({ default: FIXTURE });
    await Promise.all([loadFullSurnameDict(importer), loadFullSurnameDict(importer)]);
    expect(importer).toHaveBeenCalledTimes(1);
  });

  it('既に読み込み済みなら importer を呼ばない', async () => {
    const importer = vi.fn().mockResolvedValue({ default: FIXTURE });
    await loadFullSurnameDict(importer);
    await loadFullSurnameDict(importer);
    expect(importer).toHaveBeenCalledTimes(1);
  });

  it('失敗: false を返し、console.warn を1回だけ出し、再挑戦できる', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const failing = vi.fn().mockRejectedValue(new Error('network error'));
    const ok1 = await loadFullSurnameDict(failing);
    expect(ok1).toBe(false);
    expect(isFullSurnameDictReady()).toBe(false);
    expect(warnSpy).toHaveBeenCalledTimes(1);

    // 再挑戦: 今度は成功する importer に差し替え
    const succeeding = vi.fn().mockResolvedValue({ default: FIXTURE });
    const ok2 = await loadFullSurnameDict(succeeding);
    expect(ok2).toBe(true);
    expect(isFullSurnameDictReady()).toBe(true);
    // 失敗は1回しか warn しない(再挑戦の成功では追加で warn しない)
    expect(warnSpy).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });
});

describe('searchFullSurnames — 未読み込み時は空配列', () => {
  beforeEach(() => {
    __resetFullSurnameDictForTest();
  });

  it('読み込み前は何を渡しても空', () => {
    expect(searchFullSurnames('dubian')).toEqual([]);
  });

  it('読み込み後は前方一致で引ける', async () => {
    await loadFullSurnameDict(vi.fn().mockResolvedValue({ default: FIXTURE }));
    expect(kanjiOf(searchFullSurnames('dubian'))).toContain('渡辺');
  });

  it('日本語入力・1文字は読み込み後でも空', async () => {
    await loadFullSurnameDict(vi.fn().mockResolvedValue({ default: FIXTURE }));
    expect(searchFullSurnames('田中')).toEqual([]);
    expect(searchFullSurnames('d')).toEqual([]);
  });
});
