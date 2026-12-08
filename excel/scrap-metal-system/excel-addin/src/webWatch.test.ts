import { describe, expect, it } from 'vitest';
import { reopenDraft } from './reopen';
import { editKey, rememberWeb, replayFor, watchSlip, WEB_MEMO_MAX } from './webWatch';
import type { WebSlip } from './webPull';

/** 草稿 v3 ①③: 大窓で開いている伝票を Web が変えたとき（5 秒ごとの拉回のあと） */
const web = (o: Partial<WebSlip> = {}): WebSlip => ({
  id: 77, slipNo: 39271, version: 4, status: 'SAVED', transactionDate: '2026-11-17T15:20:00',
  customerId: 12, customerName: '架空工業', plateNo: '1234', slipType: 'PURCHASE', paymentMethod: 'CASH', remarks: '午後',
  totalAmount: 96000, items: [
    { productId: 3, productName: '雑線', grossWeight: 1280, emptyWeight: 980, dustRate: 0, weightDeduction: 0, unitPrice: 320, amount: 96000 },
    { productId: 4, productName: 'ピカ線', grossWeight: 420, emptyWeight: 380, dustRate: 1, weightDeduction: 2, unitPrice: 1240, amount: 46500 },
  ], ...o,
});
const opened = () => reopenDraft(web(), 'cid-1');
const newer = (o: Partial<WebSlip> = {}) => web({ version: 5, ...o });

describe('直している標签（打ち始める前）', () => {
  it('Web で直された: 黙って Web の版に入れ替える（紫の点・元の版も新しく）', () => {
    const d = opened();
    const w = watchSlip(d, editKey(d), newer({ remarks: '夕方' }), '11:42', 'Web');
    expect(w?.draft?.remarks).toBe('夕方');
    expect(w?.draft?.edit?.baseVersion).toBe(5);
    expect(w?.mark).toMatchObject({ kind: 'reloaded', at: '11:42' });
  });
  it('版が同じ・古い（自分の送った直しが戻ってきた等）: 何もしない', () => {
    const d = opened();
    expect(watchSlip(d, editKey(d), web(), '11:42', 'Web')).toBeUndefined();
  });
});

describe('直している標签（打ちかけ）', () => {
  it('打った値は替えない。黄色い帯と、違う欄に「Web では ○○」', () => {
    const d = opened();
    const orig = editKey(d);
    d.lines[0].gross = 1300; // 打った
    const s = newer({ items: [web().items![0], { ...web().items![1], unitPrice: 1260 }] });
    const w = watchSlip(d, orig, s, '11:42', 'Web')!;
    expect(w.draft).toBeUndefined();
    expect(w.mark.kind).toBe('changed');
    expect(w.mark.cells['1:price']).toBe('Web では ¥1,260');
    expect(w.mark.cells['0:gross']).toBe('Web では 1,280');
  });
  it('別の Excel で直された時は「別の Excel では ○○」（Web と書かない・11-18 実機で「Web では ¥960」と出た）', () => {
    const d = opened();
    const orig = editKey(d);
    d.lines[0].gross = 1300;
    const s = newer({ items: [web().items![0], { ...web().items![1], unitPrice: 1260 }] });
    const w = watchSlip(d, orig, s, '14:49', '別の Excel')!;
    expect(w.mark.cells['1:price']).toBe('別の Excel では ¥1,260');
    expect(w.mark.text).toContain('違う欄の下に「別の Excel では」');
    expect(w.mark.text).not.toContain('Web');
  });
  it('誰が・何時が分かる時（lookup の lastChanged）: 「Web で直されました（15:20 山田）」。分からなければ今のまま', () => {
    const d = opened();
    const orig = editKey(d);
    d.lines[0].gross = 1300;
    const s = newer({ items: [web().items![0], { ...web().items![1], unitPrice: 1260 }] });
    expect(watchSlip(d, orig, s, '15:21', 'Web', '15:20 山田')!.mark.text).toMatch(/^Web で直されました（15:20 山田）。打った内容はそのままです。/);
    expect(watchSlip(d, orig, s, '15:21', 'Web')!.mark.text).toMatch(/^15:21 Web で直されました（打った内容はそのままです）。/);
  });
  it('お客様・備考・行の数の違いは帯の文に', () => {
    const d = opened();
    const orig = editKey(d);
    d.remarks = 'メモ';
    const s = newer({ customerName: '架空商事', items: [web().items![0]] });
    const w = watchSlip(d, orig, s, '11:42', 'Web')!;
    expect(w.mark.text).toContain('お客様 架空商事');
    expect(w.mark.text).toContain('1 行');
  });
});

describe('赤い帯・完了・読み込みにも直した人と時刻（黄色の帯と同じ・分からなければ今のまま）', () => {
  it('作廃・完了・読み込み', () => {
    const d = opened();
    expect(watchSlip(d, editKey(d), newer({ status: 'VOID' }), '15:31', 'Web', '15:30 山田')!.mark.text).toMatch(/^この伝票は Web で作廃されました（15:30 山田）。/);
    expect(watchSlip(d, editKey(d), newer({ status: 'LEDGER_CONFIRMED' }), '15:31', 'Web', '15:30 山田')!.mark.text).toMatch(/^この伝票は完了しています（Web で出納帳へ記入済・15:30 山田）。/);
    expect(watchSlip(d, editKey(d), newer({ remarks: '夕方' }), '15:31', '別の Excel', '15:30 山田')!.mark.text).toBe('別の Excel の変更を読み込みました（15:30 山田）');
    expect(watchSlip(d, editKey(d), newer({ status: 'VOID' }), '15:31', 'Web')!.mark.text).toMatch(/^この伝票は 15:31 に Web で作廃されました。/);
    expect(watchSlip(d, editKey(d), newer({ remarks: '夕方' }), '15:31', 'Web')!.mark.text).toBe('15:31 Web の変更を読み込みました');
  });
});

describe('作廃・完了（どの標签でも）', () => {
  it('作廃: 赤い帯・直せない・印刷できない', () => {
    const d = opened();
    const w = watchSlip(d, editKey(d), newer({ status: 'VOID' }), '11:38', 'Web')!;
    expect(w.mark.kind).toBe('void');
    expect(w.mark.text).toContain('作廃');
    expect(w.draft).toBeUndefined();
  });
  it('完了（出納帳へ記入済）: 見るだけ', () => {
    const d = opened();
    const w = watchSlip(d, editKey(d), newer({ status: 'LEDGER_CONFIRMED' }), '11:30', 'Web')!;
    expect(w.mark.kind).toBe('done');
    expect(w.mark.text).toContain('直すときは Web で');
  });
  it('保存済の標签（直しでない）: 作廃だけ知らせる・中身の直しは台帳の話', () => {
    const saved = { ...opened(), edit: undefined, slipNo: 39271 };
    expect(watchSlip(saved, '', newer({ status: 'VOID' }), '11:38', 'Web')?.mark.kind).toBe('void');
    expect(watchSlip(saved, '', newer({ remarks: '夕方' }), '11:38', 'Web')).toBeUndefined();
  });
  it('違う番号の伝票・打ちかけの新しい伝票: 関係ない', () => {
    const d = opened();
    expect(watchSlip(d, editKey(d), newer({ slipNo: 1, status: 'VOID' }), '11:38', 'Web')).toBeUndefined();
    const fresh = { ...opened(), edit: undefined };
    expect(watchSlip(fresh, '', newer({ status: 'VOID' }), '11:38', 'Web')).toBeUndefined();
  });
});

describe('大窓を閉じて開き直した標签にも印を戻す（11-18 実機: 作廃の標签が開き直すと普通に直せた）', () => {
  const v = (no: number, o: Partial<WebSlip> = {}) => web({ slipNo: no, ...o });
  it('拉回で届いた伝票は番号ごとに最新だけ覚える（誰が・何時）', () => {
    let m = rememberWeb([], [{ slip: v(1, { version: 5 }), who: 'Web' }, { slip: v(2), who: '別の Excel' }], '14:30');
    m = rememberWeb(m, [{ slip: v(1, { version: 6, status: 'VOID' }), who: 'Web' }], '14:37');
    expect(m.map((x) => [x.slip.slipNo, x.slip.version, x.at, x.who])).toEqual([[2, 4, '14:30', '別の Excel'], [1, 6, '14:37', 'Web']]);
  });
  it(`覚えるのは ${WEB_MEMO_MAX} 枚まで（古いものから捨てる）・壊れた値は捨てる`, () => {
    const many = Array.from({ length: WEB_MEMO_MAX + 5 }, (_, i) => ({ slip: v(i + 1), who: 'Web' }));
    const m = rememberWeb('x' as never, many, '09:00');
    expect(m).toHaveLength(WEB_MEMO_MAX);
    expect(m[0].slip.slipNo).toBe(6);
  });
  it('戻した標签の番号に当たる分だけ、届いた時刻ごとにまとめて返す', () => {
    const m = rememberWeb(rememberWeb([], [{ slip: v(39271, { status: 'VOID', version: 6 }), who: 'Web' }], '14:37'), [{ slip: v(500), who: 'Web' }], '14:40');
    const tab = opened(); // 39271 を直している
    const other = { ...opened(), clientId: 'cid-9', edit: undefined, slipNo: undefined };
    expect(replayFor(m, [tab, other])).toEqual([{ at: '14:37', slips: [{ slip: m[0].slip, who: 'Web' }] }]);
    expect(replayFor(m, [])).toEqual([]);
    const n = rememberWeb([], [{ slip: v(39271), who: 'Web', by: '15:20 山田' }], '15:21');
    expect(replayFor(n, [tab])).toEqual([{ at: '15:21', slips: [{ slip: n[0].slip, who: 'Web', by: '15:20 山田' }] }]);
  });
  it('戻した作廃の標签に流すと、また赤い帯（直せない）', () => {
    const m = rememberWeb([], [{ slip: newer({ status: 'VOID' }), who: 'Web' }], '14:37');
    const d = opened();
    d.lines[0].gross = 1300;
    const [g] = replayFor(m, [d]);
    expect(watchSlip(d, '', g.slips[0].slip, g.at, g.slips[0].who)?.mark).toMatchObject({ kind: 'void', at: '14:37' });
  });
});
