/**
 * #1690 線上実測②: 面板が開いていて網もあるのに、台帳に手で書いた伝票が送られず（関簿して開き直すまで）、
 * 面板は「すべて系統に入っています」と言っていた。大王 11-24 裁定: 手を止めて 30 秒で自動で送る・それまで「未送信」と言う。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HAND_IDLE_MS, HandWatch, handSlips, handText } from './handWatch';
import { PENDING, SYNCED, type Row } from './ledger';

const r = (no: string, o: Partial<Record<string, unknown>> = {}): Row =>
  ({ 伝票番号: no, clientId: '', version: '', 状態: '', 品名: 'アルミ缶', 総重量: 2, 皮重: 0, ...o } as unknown as Row);
const H = '仮-ABC234-H261124-01';

describe('手書きの伝票を見つける', () => {
  it('状態が空・番号と品名がある行だけ（未同期・同期済・番号の無い行・品名の無い行は数えない）', () => {
    const rows = [r(H), r(H, { 品名: '銅' }), r('100', { 状態: PENDING }), r('101', { 状態: SYNCED }), r(''), r('仮-ABC234-H261124-02', { 品名: '' })];
    expect([...handSlips(rows).keys()]).toEqual([H]);
  });
  it('中身（重さ・品名・行数）が変われば指紋も変わる', () => {
    const a = handSlips([r(H)]).get(H);
    expect(handSlips([r(H, { 総重量: 3 })]).get(H)).not.toBe(a);
    expect(handSlips([r(H), r(H)]).get(H)).not.toBe(a);
    expect(handSlips([r(H)]).get(H)).toBe(a);
  });
});

describe('手を止めて 30 秒で送る', () => {
  it('書いている間（指紋が変わり続ける）は送らない・30 秒変わらなければ送る', () => {
    const w = new HandWatch(HAND_IDLE_MS);
    expect(HAND_IDLE_MS).toBe(30_000);
    expect(w.observe(handSlips([r(H)]), 0).size).toBe(0);
    expect(w.observe(handSlips([r(H, { 総重量: 3 })]), 20_000).size).toBe(0); // まだ書いている
    expect(w.observe(handSlips([r(H, { 総重量: 3 })]), 45_000).size).toBe(0); // 変わってから 25 秒
    expect([...w.observe(handSlips([r(H, { 総重量: 3 })]), 50_000)]).toEqual([H]); // 30 秒
  });
  it('送ると決めたら数え直す（送れなかったとき 5 秒ごとに送り直さない）', () => {
    const w = new HandWatch(HAND_IDLE_MS);
    const s = handSlips([r(H)]);
    w.observe(s, 0);
    expect(w.observe(s, 30_000).size).toBe(1);
    expect(w.observe(s, 35_000).size).toBe(0);
    expect(w.observe(s, 60_000).size).toBe(1);
  });
  it('送れた（状態が同期済になって手書きでなくなった）伝票は忘れる', () => {
    const w = new HandWatch(HAND_IDLE_MS);
    w.observe(handSlips([r(H)]), 0);
    expect(w.count).toBe(1);
    w.observe(handSlips([r(H, { 状態: SYNCED })]), 5_000);
    expect(w.count).toBe(0);
  });
});

describe('30 秒たった伝票だけ送る（A 差し戻し①: 書いている途中の別の手書きまで一緒に送っていた）', () => {
  const H2 = '仮-ABC234-H261124-02';
  it('止まって 30 秒の伝票だけ返す・まだ書いている伝票は held（送らない）に入る', () => {
    const w = new HandWatch(HAND_IDLE_MS);
    w.observe(handSlips([r(H), r(H2)]), 0);
    const ready = w.observe(handSlips([r(H), r(H2, { 総重量: 9 })]), 30_000); // H2 はまだ書いている
    expect([...ready]).toEqual([H]);
    expect([...w.held()]).toEqual([H2]);
  });
  it('見回りの外の補発（保存・来網・20 秒ごと）でも、書いている途中の伝票は held のまま', () => {
    const w = new HandWatch(HAND_IDLE_MS);
    w.observe(handSlips([r(H), r(H2)]), 0);
    w.observe(handSlips([r(H), r(H2)]), 10_000);
    expect([...w.held()].sort()).toEqual([H, H2]);
  });
  it('起動したて（まだ何も見ていない）は何も止めない＝開き直したら前のとおり全部送る', () => {
    expect(new HandWatch(HAND_IDLE_MS).held().size).toBe(0);
  });
});

describe('面板の言い方（「すべて系統に入っています」と言わない）', () => {
  it('手書きがあれば枚数と「止めて 30 秒で送る」', () => {
    expect(handText(0)).toBe('');
    expect(handText(2)).toBe('手書き 未送信 2 枚（書き終えて 30 秒で送ります）');
  });
});

describe('面板への組み込み（main.ts）', () => {
  const main = readFileSync(resolve(__dirname, 'main.ts'), 'utf8');
  it('5 秒の拉回と同じ間隔で手書きを見回り、30 秒止まった伝票があれば補発する', () => {
    expect(main).toContain('setInterval(() => { if (session) { void pullNow(); void checkHand(); } }, PULL_MS);');
    expect(main).toMatch(/const rows = await book\.readLedger\(\);\s+const ready = handWatch\.observe\(handSlips\(rows\), now\);\s+if \(ready\.size\) await syncNow\('hand'\);/);
  });
  it('補発はどの理由でも、書いている途中の手書きを送らない（A 差し戻し①）', () => {
    expect(main).toContain('resync(book, api, uuid, { force: forceIds, hold: handWatch.held() })');
  });
  it('台帳が変わった事件で早く見る・同期の欄に手書きの枚数を出す（「すべて系統に入っています」と言わない）', () => {
    expect(main).toContain('book.onLedgerChanged?.(() => { handDirty = true; });');
    expect(main).toContain("handText(hand), drift.length ? `Excel と系統が違う ${drift.length} 枚` : '', pullText()].filter(Boolean).join('・');");
    expect(main).toContain("pend || pick || hand || drift.length || pullFails >= PULL_WARN_AFTER ? 'sync wn' : 'sync';");
  });
});
