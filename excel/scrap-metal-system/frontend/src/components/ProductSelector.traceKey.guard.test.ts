/**
 * ⑬ 商品選択の使い方の記録は、開いた伝票の開単の軌跡へ載せる（Codex P2・#1624）。
 * 宿主は SlipForm の 1 か所だけ。鍵を渡し忘れると、取り消し・戻すの応答が返るまでに
 * タブを替えたとき、記録が移った先の伝票へ混ざる（描画テストは鍵を自分で渡すので、この接線は見えない）。
 */
import { describe, expect, it } from 'vitest';

describe('ProductSelector の宿主が開単の軌跡の鍵を渡す', () => {
  it('SlipForm の <ProductSelector> は traceKey={pcTraceKey(tabId, tab?.createdAt)} を渡す（開単の軌跡と同じ鍵）', async () => {
    const src = (await import('./SlipForm.tsx?raw')).default as string;
    expect(src.length).toBeGreaterThan(100_000); // 読めている
    const blocks = src.split('<ProductSelector\n').slice(1).map((b) => b.slice(0, b.indexOf('/>')));
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toContain('traceKey={pcTraceKey(tabId, tab?.createdAt)}');
    // 開単の軌跡そのものも同じ式で鍵を作っている（ここがずれると別の軌跡を指す）
    expect(src).toContain('pcTraceKeyRef.current = pcTraceKey(tabId, tab?.createdAt);');
  });
});
