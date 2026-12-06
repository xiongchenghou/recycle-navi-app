import { afterEach, describe, expect, it, vi } from 'vitest';
import { CandidateThumbStore } from './candidateThumbCache';
import { idDocumentApi } from '../../api/idDocuments';

// has() は「待たずに乗ってよいか」を決める（#1775 A2 指摘 P3: 変異しても緑のままだった）。
// 読み込み中・読めた物は true（付き直った行は待たない）、読めなかった物・捨てた物は false（取り直す前に落ち着くのを待つ）。
const payload = { data: { mime: 'image/png', imageBase64: 'AQ==' } } as Awaited<ReturnType<typeof idDocumentApi.getSideImage>>;
afterEach(() => { vi.restoreAllMocks(); });

describe('CandidateThumbStore.has', () => {
  it('知らない鍵は false', () => {
    expect(new CandidateThumbStore().has('s1')).toBe(false);
  });

  it('🔴 読み込み中も読めた後も true', async () => {
    let resolve!: (value: typeof payload) => void;
    vi.spyOn(idDocumentApi, 'getSideImage').mockImplementation(() => new Promise(r => { resolve = r; }));
    const store = new CandidateThumbStore();
    const loading = store.load(1, 's1');
    expect(store.has('s1'), '読み込み中').toBe(true);
    resolve(payload);
    await loading;
    expect(store.has('s1'), '読めた後').toBe(true);
  });

  it('🔴 読めなかった物は false（取り直すときは落ち着くのを待つ）', async () => {
    vi.spyOn(idDocumentApi, 'getSideImage').mockRejectedValue(new Error('x'));
    const store = new CandidateThumbStore();
    await store.load(1, 's1');
    expect(store.has('s1')).toBe(false);
  });

  it('🔴 一覧を閉じた（clear）・候補から消えた（retain）物は false', async () => {
    vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue(payload);
    const store = new CandidateThumbStore();
    await store.load(1, 's1');
    await store.load(2, 's2');
    store.retain(new Set([2]));
    expect(store.has('s1'), 'retain で消えた客').toBe(false);
    expect(store.has('s2'), 'retain で残った客').toBe(true);
    store.clear();
    expect(store.has('s2'), 'clear の後').toBe(false);
  });
});
