import { describe, expect, it } from 'vitest';
import source from './CounterTabletPage.tsx?raw';

/* 🔴 #1159（本番 10-27 首扫失败の hotfix）: 動画からの「読み取る」は新しいコマを最長 600ms 待ってから onRead を呼ぶ。
   その間に PC が受付を替える・閉じると、押した時の受付の handleRead が遅れて来る。handleRead は下で資料を消して
   reading を立てるので、受付の照合は<b>その前</b>に要る（Codex 指摘 P2）。 */
describe('handleRead は押した時の受付がまだ今の受付かを先に確かめる', () => {
  it('照合は資料を消す・reading を立てるより前', () => {
    const start = source.indexOf('const handleRead = useCallback(');
    expect(start).toBeGreaterThan(0);
    const body = source.slice(start, start + 4000);
    const guard = body.indexOf('if (currentSessionIdRef.current !== session.id) return;');
    expect(guard).toBeGreaterThan(0);
    expect(guard).toBeLessThan(body.indexOf('setIdDoc(null)'));
    expect(guard).toBeLessThan(body.indexOf('setReading(true)'));
  });
});
