import { describe, expect, it } from 'vitest';
import { historyPdfFilename, historyPdfSource } from './historyPdfSource';

describe('履歴PDFの取得元', () => {
  it('保存版と現在の記録を区別する', () => {
    expect(historyPdfSource({ 'x-pdf-source': 'FROZEN_SNAPSHOT', 'x-pdf-snapshot-version': '3' }))
      .toEqual({ kind: 'FROZEN_SNAPSHOT', version: 3 });
    expect(historyPdfSource({ 'x-pdf-source': 'CURRENT_RECORD' })).toEqual({ kind: 'CURRENT_RECORD' });
  });
  it.each([undefined, '', '0', '-1', '1.5', '01', ' 1', '1e3', '9007199254740992', ['1']])
    ('不明な版 %s を保存版と呼ばない', (version) => {
      expect(historyPdfSource({ 'x-pdf-source': 'FROZEN_SNAPSHOT', 'x-pdf-snapshot-version': version }))
        .toEqual({ kind: 'UNKNOWN' });
    });
  it('旧サーバー・未知の取得元・矛盾する版を未確認として扱う', () => {
    for (const headers of [{}, { 'x-pdf-source': 'snapshot' },
      { 'x-pdf-source': 'CURRENT_RECORD', 'x-pdf-snapshot-version': '1' }]) {
      expect(historyPdfSource(headers)).toEqual({ kind: 'UNKNOWN' });
    }
  });
  it('現在の画面と種類や日付が異なってもPDF側の日本語ファイル名を採用する', () => {
    expect(historyPdfFilename({ 'content-disposition': "attachment; filename*=UTF-8''%E8%B2%B7%E3%81%84%E4%BC%9D%E7%A5%A8_8888_20260928.pdf" }, '売り伝票_9999_20261003.pdf'))
      .toBe('買い伝票_8888_20260928.pdf');
  });
  it.each(['../old.pdf', 'folder/old.pdf', 'folder\\old.pdf', 'bad\n.pdf', 'old.html', 'x'.repeat(181) + '.pdf'])
    ('危険・異常な名前 %s は従来名へ戻す', filename => {
      expect(historyPdfFilename({ 'content-disposition': `attachment; filename="${filename}"` }, 'fallback.pdf'))
        .toBe('fallback.pdf');
    });
});
