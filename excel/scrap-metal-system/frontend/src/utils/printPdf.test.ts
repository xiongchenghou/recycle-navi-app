import { describe, it, expect } from 'vitest';
import { parseContentDispositionFilename } from './printPdf';

describe('parseContentDispositionFilename', () => {
  it('RFC 5987 の UTF-8 エンコード形式を読める(後端 PdfFilenameUtil の実際の出力形)', () => {
    const header =
      "attachment; filename*=UTF-8''%E8%B2%B7%E3%81%84%E4%BC%9D%E7%A5%A8_90034_20260824.pdf";
    expect(parseContentDispositionFilename(header)).toBe('買い伝票_90034_20260824.pdf');
  });

  it('プレーンな filename="..." 形式も読める', () => {
    expect(parseContentDispositionFilename('attachment; filename="slip.pdf"')).toBe('slip.pdf');
  });

  it('クォート無しの filename= も読める', () => {
    expect(parseContentDispositionFilename('attachment; filename=slip.pdf')).toBe('slip.pdf');
  });

  it('ヘッダが無ければ null(document.title を差し替えない合図)', () => {
    expect(parseContentDispositionFilename(undefined)).toBeNull();
    expect(parseContentDispositionFilename(null)).toBeNull();
    expect(parseContentDispositionFilename('')).toBeNull();
  });

  it('filename が無いヘッダなら null', () => {
    expect(parseContentDispositionFilename('attachment')).toBeNull();
  });
});
