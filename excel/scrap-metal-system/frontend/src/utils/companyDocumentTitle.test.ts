// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_DOCUMENT_TITLE, applyCompanyDocumentTitle, nextDocumentTitle, resetCompanyDocumentTitleForTest,
} from './companyDocumentTitle';

const INDEX_HTML = Object.values(
  import.meta.glob('../../index.html', { query: '?raw', import: 'default', eager: true }),
) as string[];

describe('タブ名の初期文言は index.html と同じ', () => {
  it('index.html の <title> と DEFAULT_DOCUMENT_TITLE が一致する', () => {
    expect(INDEX_HTML).toHaveLength(1); // 母数: index.html を 1 枚読めた
    const m = INDEX_HTML[0].match(/<title>([^<]*)<\/title>/);
    expect(m?.[1]).toBe(DEFAULT_DOCUMENT_TITLE);
  });
});

describe('nextDocumentTitle', () => {
  it('固定文言のままなら社名にする', () => {
    expect(nextDocumentTitle(DEFAULT_DOCUMENT_TITLE, '仁和商事(株)', null)).toBe('仁和商事(株)');
  });
  it('社名が未着・空白だけなら書き換えない', () => {
    expect(nextDocumentTitle(DEFAULT_DOCUMENT_TITLE, undefined, null)).toBeNull();
    expect(nextDocumentTitle(DEFAULT_DOCUMENT_TITLE, '   ', null)).toBeNull();
  });
  it('前後の空白は落とす', () => {
    expect(nextDocumentTitle(DEFAULT_DOCUMENT_TITLE, ' 仁和商事(株) ', null)).toBe('仁和商事(株)');
  });
  it('前回付けた社名のままなら、新しい社名へ替える', () => {
    expect(nextDocumentTitle('仁和商事(株)', '仁和商事株式会社', '仁和商事(株)')).toBe('仁和商事株式会社');
  });
  it('他人が差し替えたタブ名（印刷のファイル名・行情ページ）は上書きしない', () => {
    expect(nextDocumentTitle('伝票_100123', '仁和商事(株)', null)).toBeNull();
    expect(nextDocumentTitle('伝票_100123', '仁和商事(株)', '仁和商事(株)')).toBeNull();
  });
  it('同じなら何もしない', () => {
    expect(nextDocumentTitle('仁和商事(株)', '仁和商事(株)', '仁和商事(株)')).toBeNull();
  });
});

describe('applyCompanyDocumentTitle', () => {
  beforeEach(() => {
    resetCompanyDocumentTitleForTest();
    document.title = DEFAULT_DOCUMENT_TITLE;
  });

  it('社名を付け、社名が変わればそれに付け替える', () => {
    applyCompanyDocumentTitle('仁和商事(株)');
    expect(document.title).toBe('仁和商事(株)');
    applyCompanyDocumentTitle('仁和商事株式会社');
    expect(document.title).toBe('仁和商事株式会社');
  });

  it('印刷が差し替えている間に社名が届いても、印刷の名前を残す', () => {
    document.title = '伝票_100123';
    applyCompanyDocumentTitle('仁和商事(株)');
    expect(document.title).toBe('伝票_100123');
  });
});
