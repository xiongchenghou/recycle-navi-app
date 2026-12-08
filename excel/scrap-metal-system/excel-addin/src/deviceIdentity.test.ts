import { describe, expect, it } from 'vitest';
import { bindDevice, judge, normPlace } from './deviceIdentity';

const here = { place: normPlace('/Users/a/伝票.xlsx'), machine: 'm1' };

describe('端末ID はこのファイル・この PC のもの（コピーした工作簿で仮番の記号を共用しない）', () => {
  it('まだ無ければ発行', () => {
    expect(judge({}, here)).toEqual({ kind: 'issue' });
  });
  it('同じ場所・同じ PC なら そのまま', () => {
    expect(judge({ deviceId: 'd', ...here }, here)).toEqual({ kind: 'keep' });
  });
  it('別の場所（別名で保存・ファイルのコピー）なら取り直す', () => {
    expect(judge({ deviceId: 'd', ...here }, { ...here, place: normPlace('/Users/a/伝票 のコピー.xlsx') }))
      .toEqual({ kind: 'reissue', why: 'place' });
  });
  it('同じパスでも別の PC（USB で同じデスクトップへ）なら取り直す', () => {
    expect(judge({ deviceId: 'd', ...here }, { ...here, machine: 'm2' })).toEqual({ kind: 'reissue', why: 'machine' });
  });
  it('前の版の工作簿（場所・PC が未記録）は今の場所を記録するだけ', () => {
    expect(judge({ deviceId: 'd' }, here)).toEqual({ kind: 'adopt' });
    expect(judge({ deviceId: 'd', place: here.place }, here)).toEqual({ kind: 'adopt' });
  });
  it('分からないもの（未保存の新しい工作簿・ブラウザ保存が使えない）では取り直さない', () => {
    expect(judge({ deviceId: 'd', ...here }, { place: '', machine: '' })).toEqual({ kind: 'keep' });
  });
  it('場所は大文字小文字・区切り・?以降・%エンコードの違いを同じと見る', () => {
    expect(normPlace('C:\\Users\\A\\伝票.xlsx')).toBe(normPlace('c:/users/a/伝票.xlsx'));
    expect(normPlace('https://x.sharepoint.com/Doc/%E4%BC%9D%E7%A5%A8.xlsx?web=1')).toBe(normPlace('https://x.sharepoint.com/doc/伝票.xlsx'));
    expect(normPlace('')).toBe('');
  });
});

describe('工作簿をコピーした時の流れ（MemoryBook）', () => {
  it('元はそのまま・コピーは新しい端末ID・どちらも 2 回目は keep', async () => {
    const { MemoryBook } = await import('./book');
    const orig = new MemoryBook();
    let n = 0;
    const id = () => `id${++n}`;
    const a = { place: normPlace('/x/伝票.xlsx'), machine: 'm1' };
    expect((await bindDevice(orig, a, id)).verdict.kind).toBe('issue');
    // ファイルのコピー = 中身（端末ID・場所）がそのまま別の場所へ
    const copy = new MemoryBook();
    Object.assign(copy, { deviceId: orig.deviceId, bound: { ...orig.bound } });
    const b = { ...a, place: normPlace('/x/伝票 のコピー.xlsx') };
    const r = await bindDevice(copy, b, id);
    expect(r).toEqual({ deviceId: 'id2', verdict: { kind: 'reissue', why: 'place' } });
    expect((await bindDevice(copy, b, id)).verdict.kind).toBe('keep');
    expect(await bindDevice(orig, a, id)).toEqual({ deviceId: 'id1', verdict: { kind: 'keep' } });
  });
});
