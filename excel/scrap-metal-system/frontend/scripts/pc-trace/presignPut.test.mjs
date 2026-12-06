import { describe, it, expect } from 'vitest';
import { presign } from './presignPut.mjs';

// AWS 公式ドキュメント（SigV4 query 文字列認証）の固定サンプル
const DOC = {
  method: 'GET',
  bucket: 'examplebucket',
  key: 'test.txt',
  region: 'us-east-1',
  expires: 86400,
  accessKey: 'AKIAIOSFODNN7EXAMPLE',
  secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  now: new Date(Date.UTC(2013, 4, 24, 0, 0, 0)),
};

describe('presign', () => {
  it('GET: AWS 文書のサンプル署名と逐字一致', () => {
    const url = presign(DOC);
    expect(url).toContain('X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
    expect(url.startsWith('https://examplebucket.s3.amazonaws.com/test.txt?')).toBe(true);
  });

  it('メソッドが署名に入る（PUT は GET と別の署名）', () => {
    const put = presign({ ...DOC, method: 'PUT' });
    expect(put).not.toContain('aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
    expect(put).toMatch(/X-Amz-Signature=[0-9a-f]{64}$/);
  });

  it('セッショントークンは署名対象の query に入る', () => {
    const url = presign({ ...DOC, method: 'PUT', sessionToken: 'TOK/EN+1' });
    expect(url).toContain('X-Amz-Security-Token=TOK%2FEN%2B1');
    const noTok = presign({ ...DOC, method: 'PUT' });
    expect(url.match(/X-Amz-Signature=(\w+)/)[1]).not.toBe(noTok.match(/X-Amz-Signature=(\w+)/)[1]);
  });

  it('東京リージョンは region 付きホスト・キーの / は残す', () => {
    const url = presign({ ...DOC, region: 'ap-northeast-1', key: 'pc-trace-export/a b.json' });
    expect(url.startsWith('https://examplebucket.s3.ap-northeast-1.amazonaws.com/pc-trace-export/a%20b.json?')).toBe(true);
    expect(url).toContain('X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fap-northeast-1%2Fs3%2Faws4_request');
  });
});
