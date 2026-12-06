import { waitFor } from '@testing-library/react';
import { expect } from 'vitest';

/**
 * 受付が画面に来た直後の効果が<b>流れ終わるまで</b>待つ —— 描画テストで読み取りの釦を最初に押す前に呼ぶ。
 *
 * <p>🔴 {@code CounterTabletPage} の「受付が替わったら読み取りを止める」後始末（{@code session?.id} の効果）は、
 * 受付が「無し → 来た」に替わった時にも走る。釦が DOM に出た直後・効果が流れる前に押すと、
 * <b>押したばかりの読み取りをその後始末が止める</b>（読みは黙って終わり、頁は IDLE のまま）。
 * 人の指では起きない間合いだが、テストは {@code findByTestId} が返った瞬間に押す ——
 * {@code findBy} の戻り（setTimeout 0）と React の効果（setImmediate/MessageChannel）は Node では順が決まらず、
 * 負荷が高いと前者が先に来る。CI で「profile-back が見つからない」と時々赤くなっていた原因（1.1 が 2026-10-17 に再現）。</p>
 *
 * <p>合図は受付の見張り（{@code fetchCurrentCounterSession(id, version)} —— 引数 2 つ）の 1 回目。
 * 見張りは同じ効果の段で同期に始まり、同じ commit の効果は後始末が全部先に走るので、
 * 見張りが始まっていれば読み取りを止める後始末はもう済んでいる。</p>
 *
 * @param current {@code fetchCurrentCounterSession} の mock
 * @param sessionId 来た受付の id
 */
export async function waitReceptionSettled(current: { mock: { calls: unknown[][] } }, sessionId: string): Promise<void> {
  await waitFor(() => expect(current.mock.calls.some(c => c[0] === sessionId && c.length >= 2)).toBe(true));
}
