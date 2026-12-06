import { describe, it, expect } from 'vitest';
import raw from './CounterFaces.tsx?raw';

/**
 * 🔴 「カメラを開き直す枠」は<b>指以外からも届く</b>こと（2026-09-17）。
 *
 * <p>iOS は手勢の無い getUserMedia を断るので、枠そのものを触れるようにした。
 * ところが押せる見た目でない箱へ onClick だけ足すと、<b>鍵盤の人と読み上げの人には
 * 存在しない釦</b>になる —— 唯一のカメラ復旧手段が、その人たちにだけ無い。</p>
 *
 * <p>⚠️ 実装を見る釘なのは、この形が<b>描画テストでは落ちない</b>から。
 * 指で押す試験は通ってしまい、欠けているのは「別の入力手段」だけなので、
 * 振る舞いの断言では捕まらない。</p>
 */
describe('カメラを開き直す枠', () => {
  it('onClick を持つなら、onKeyDown / role / tabIndex も揃っている', () => {
    const hasClick = /onClick:\s*onRetryCamera/.test(raw);
    expect(hasClick).toBe(true);                       // 陽性対照: 接線が在る
    expect(raw).toMatch(/onKeyDown:/);
    expect(raw).toMatch(/role:\s*'button'/);
    expect(raw).toMatch(/tabIndex:\s*0/);
  });

  it('Enter と Space の両方を拾う（読み上げは Space を送る）', () => {
    const block = raw.slice(raw.indexOf('onKeyDown:'), raw.indexOf('onKeyDown:') + 320);
    expect(block).toContain("'Enter'");
    expect(block).toContain("' '");
  });

  it('🔴 映像が出ている間は素の箱へ戻す（押せない物に停留所を残さない）', () => {
    expect(raw).toMatch(/camera === 'READY' \|\| !onRetryCamera\s*\n?\s*\?\s*\{\}/);
  });
});
