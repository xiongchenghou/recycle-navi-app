import { describe, it, expect } from 'vitest';
import { createEpochGuard } from './epochGuard';

// ========== 基本動作 ==========

describe('createEpochGuard — 基本動作', () => {
  it('初期エポックは最新扱い', () => {
    const g = createEpochGuard();
    expect(g.isCurrent(g.current())).toBe(true);
  });

  it('next() で進めると、以前にキャプチャした値は陳腐化する', () => {
    const g = createEpochGuard();
    const captured = g.current();
    g.next();
    expect(g.isCurrent(captured)).toBe(false);
    expect(g.isCurrent(g.current())).toBe(true);
  });

  it('ガード同士は独立（別インスタンスは干渉しない）', () => {
    const a = createEpochGuard();
    const b = createEpochGuard();
    const capturedB = b.current();
    a.next();
    expect(b.isCurrent(capturedB)).toBe(true);
  });
});

// ========== 顧客統合ウィザードのプレビュー競合（F4 FIX A の再現） ==========

/**
 * CustomerMergeWizard の loadPreview と同じ手順を最小構成で再現する。
 * 統合は取り消せないため、「古い比較結果を見たまま実行してしまう」ことを
 * 構造的に起こせないことをここで固定する。
 */
function makeWizard(fetch: (pair: string) => Promise<string>) {
  const guard = createEpochGuard();
  const state = { preview: null as string | null, loading: false, error: null as string | null };

  return {
    state,
    /** 統合元/統合先が変わった（＝入れ替え・解除を含む）ときの節目 */
    changeSelection() {
      guard.next();
      state.preview = null;
      state.error = null;
    },
    async loadPreview(pair: string) {
      const epoch = guard.current();
      state.loading = true;
      state.error = null;
      try {
        const data = await fetch(pair);
        if (!guard.isCurrent(epoch)) return;
        state.preview = data;
      } catch (err) {
        if (!guard.isCurrent(epoch)) return;
        state.preview = null;
        state.error = String(err);
      } finally {
        if (guard.isCurrent(epoch)) state.loading = false;
      }
    },
  };
}

describe('プレビュー競合ガード — 統合元の切替中に古い結果を描かない', () => {
  it('遅れて返る旧プレビューは破棄され、新しい選択の結果だけが残る', async () => {
    const resolvers: Record<string, (v: string) => void> = {};
    const w = makeWizard(
      (pair) => new Promise<string>((resolve) => { resolvers[pair] = resolve; })
    );

    const oldReq = w.loadPreview('A→T');
    w.changeSelection(); // 統合元を差し替え
    const newReq = w.loadPreview('B→T');

    // 新しい方が先に返り、そのあとで古い方が返る（典型的な追い越し）
    resolvers['B→T']('プレビュー B');
    await newReq;
    resolvers['A→T']('プレビュー A');
    await oldReq;

    expect(w.state.preview).toBe('プレビュー B');
    expect(w.state.loading).toBe(false);
  });

  it('旧リクエストの失敗が、新しいプレビューを消さない', async () => {
    const resolvers: Record<string, (v: string) => void> = {};
    const rejecters: Record<string, (e: unknown) => void> = {};
    const w = makeWizard(
      (pair) =>
        new Promise<string>((resolve, reject) => {
          resolvers[pair] = resolve;
          rejecters[pair] = reject;
        })
    );

    const oldReq = w.loadPreview('A→T');
    w.changeSelection();
    const newReq = w.loadPreview('B→T');

    resolvers['B→T']('プレビュー B');
    await newReq;
    rejecters['A→T'](new Error('timeout'));
    await oldReq;

    expect(w.state.preview).toBe('プレビュー B');
    expect(w.state.error).toBeNull();
  });

  it('陳腐化したレスポンスは loading を落とさない（新リクエストは進行中のまま）', async () => {
    const resolvers: Record<string, (v: string) => void> = {};
    const w = makeWizard(
      (pair) => new Promise<string>((resolve) => { resolvers[pair] = resolve; })
    );

    const oldReq = w.loadPreview('A→T');
    w.changeSelection();
    const newReq = w.loadPreview('B→T');

    resolvers['A→T']('プレビュー A'); // 古い方だけが返った時点
    await oldReq;
    expect(w.state.loading).toBe(true);
    expect(w.state.preview).toBeNull();

    resolvers['B→T']('プレビュー B');
    await newReq;
    expect(w.state.loading).toBe(false);
    expect(w.state.preview).toBe('プレビュー B');
  });

  it('選択を変えなければ結果はそのまま反映される（ガードが過剰に捨てない）', async () => {
    const w = makeWizard(async (pair) => `プレビュー ${pair}`);
    await w.loadPreview('A→T');
    expect(w.state.preview).toBe('プレビュー A→T');
    expect(w.state.loading).toBe(false);
  });
});
