import { describe, expect, it } from 'vitest';
import { MemoryBook } from './book';
import { CHECK, PENDING, SYNCED, type Row } from './ledger';
import { nextProvisional } from './provisional';
import { DONE, PICK, VOIDED } from './webPull';
import { mergeKeepNos, planRollOff, rollCutoff, rollNote, rollOffOnce, serverDayOf } from './rollOff';

/** 大王 11-23「第二天自动删掉」: 前日までの 同期済 の伝票だけ台帳から外す。残す場合は伝票ごと残す */
const TODAY = '2026-11-24';
const YDAY = '2026-11-23';
const NOW = new Date('2026-11-24T08:01:00+09:00');
let cid = 0;
const row = (no: number | string, o: Partial<Record<string, unknown>> = {}): Row =>
  ({ 伝票番号: no, clientId: `c-${++cid}`, version: 1, 日付: YDAY, 車号: '1234', 品名: 'アルミ缶', 総重量: 30, 皮重: 10, 状態: SYNCED, 最後エラー: '', 仮番: '', ...o } as unknown as Row);
const nos = (rows: Row[], idx: number[]) => [...new Set(idx.map((i) => rows[i].伝票番号))];

describe('外す伝票の選び方（切れ目＝今日）', () => {
  it('昨日の日付: 同期済だけ外し、今日の伝票は残す', () => {
    const rows = [row(101), row(101, { 品名: '銅' }), row(102, { 状態: PENDING }), row(103, { 日付: TODAY })];
    const p = planRollOff(rows, TODAY);
    expect(nos(rows, p.idx)).toEqual([101]);
    expect(p).toMatchObject({ slips: 1, idx: [0, 1], from: YDAY, to: YDAY });
  });

  it('未同期の伝票は残す', () => {
    expect(planRollOff([row(201, { 状態: PENDING })], TODAY).idx).toEqual([]);
  });

  it('要確認の伝票は残す', () => {
    expect(planRollOff([row(202, { 状態: CHECK })], TODAY).idx).toEqual([]);
  });

  it('送れなかった（最後エラーあり）伝票は、状態が同期済でも残す', () => {
    expect(planRollOff([row(203, { 最後エラー: '409 版が違います' })], TODAY).idx).toEqual([]);
  });

  it('手書きの行（clientId もサーバーの版も空で中身あり）は残す', () => {
    expect(planRollOff([row(204, { clientId: '', version: '' })], TODAY).idx).toEqual([]);
  });

  it('Web から取り込んだ行（clientId 空・version あり・同期済）は外す（11-23 Mac 実測で見つけた）', () => {
    expect(planRollOff([row(205, { clientId: '', version: 3 })], TODAY).idx).toEqual([0]);
  });

  it('伝票を割らない: 1 行でも残す行があれば、その伝票は全部残す', () => {
    const rows = [row(301), row(301, { 状態: PENDING }), row(301, { clientId: '', version: '' }), row(302)];
    expect(nos(rows, planRollOff(rows, TODAY).idx)).toEqual([302]);
    expect(planRollOff([row(303), row(303, { 最後エラー: 'x' })], TODAY).idx).toEqual([]);
  });

  it('日付が読めない伝票・空の行は触らない', () => {
    const rows = [row(401, { 日付: '' }), { 伝票番号: '', clientId: '', 状態: '' } as unknown as Row];
    expect(planRollOff(rows, TODAY).idx).toEqual([]);
  });

  it('Excel の日付（通し番号）も読む', () => {
    // 46349 = 2026-11-23
    expect(planRollOff([row(402, { 日付: 46349 })], TODAY).idx).toEqual([0]);
  });
});

describe('時計がずれた PC で外しすぎない（切れ目＝min(PC の今日, サーバーの日付)）', () => {
  it('サーバーの日付をまだ見ていない（新しい簿）: 何も外さない', () => {
    expect(rollCutoff(NOW, undefined)).toBeUndefined();
    expect(planRollOff([row(501)], undefined).idx).toEqual([]);
  });

  it('PC の時計が 1 日先: サーバーがまだ昨日なら、昨日の伝票は残す', () => {
    const ahead = new Date('2026-11-25T08:00:00+09:00');
    expect(rollCutoff(ahead, YDAY)).toBe(YDAY);
    expect(planRollOff([row(502)], rollCutoff(ahead, YDAY)).idx).toEqual([]);
  });

  it('PC の時計が遅れている: PC の今日が切れ目（外す量が減るだけ）', () => {
    expect(rollCutoff(new Date('2026-11-23T08:00:00+09:00'), TODAY)).toBe(YDAY);
  });

  it('サーバーの日付は届いた変更の時刻（JST）から進める・戻さない', () => {
    expect(serverDayOf(['2026-11-24T07:59:01.2', '2026-11-23T22:00:00'], YDAY)).toBe(TODAY);
    expect(serverDayOf(['2026-11-22T10:00:00', '', null], YDAY)).toBe(YDAY);
  });

  it('UTC の深夜でも JST の日付で比べる', () => {
    expect(rollCutoff(new Date('2026-11-23T15:30:00Z'), TODAY)).toBe(TODAY); // JST 11-24 00:30
  });
});

describe('外したあとも仮番が重ならない', () => {
  it('外した行の一番大きい仮番を _端末 に残し、次の仮番はその続き', async () => {
    const id = 'dev-1';
    const book = new MemoryBook();
    const mark = nextProvisional(id, []).split('-')[1];
    book.rows = [row(601, { 仮番: `仮-${mark}-007` }), row(602, { 仮番: `仮-${mark}-003` }), row(603, { 日付: TODAY })];
    book.pull = { cursor: 'c1', serverDay: TODAY };
    const p = await rollOffOnce(book, NOW, '11-24 08:01');
    expect(p.slips).toBe(2);
    expect(book.rows.map((r) => r.伝票番号)).toEqual([603]);
    expect(book.pull.keepNos).toEqual([`仮-${mark}-007`]);
    expect(book.rollLog).toBe(`11-24 08:01 伝票 2 枚・2 行（${YDAY}〜${YDAY}）`);
    const keep = (book.pull.keepNos ?? []).map((k) => ({ 仮番: k }));
    expect(nextProvisional(id, [...book.rows, ...keep])).toBe(`仮-${mark}-008`);
  });

  it('前に残した仮番と合わせて大きい方を残す', () => {
    expect(mergeKeepNos(['仮-ABCDEF-009'], ['仮-ABCDEF-004', '仮-XYZ234-002'])).toEqual(['仮-ABCDEF-009', '仮-XYZ234-002']);
  });

  it('外す物が無ければ _端末 にも台帳にも触らない', async () => {
    const book = new MemoryBook();
    book.rows = [row(701, { 日付: TODAY })];
    book.pull = { cursor: 'c1', serverDay: TODAY };
    const p = await rollOffOnce(book, NOW, '11-24 08:01');
    expect(p.slips).toBe(0);
    expect(book.rollLog).toBeUndefined();
    expect(book.pull.keepNos).toBeUndefined();
  });
});

it('面板の文言', () => {
  expect(rollNote(12)).toBe('前日までの伝票 12 枚を台帳から外しました（Web で見られます）');
});

/** 統括窗 11-23 Mac 旧簿: Web 来の行の状態は大半が「完了」（記入済）。同期済だけ外すと台帳が瘦せない */
describe('Web の状態の値ごと（拉回が書く値は 同期済・完了・作廃 だけ・webPull.ts ledgerState）', () => {
  const web = (no: number, 状態: string) => row(no, { clientId: '', version: 7, 状態 });
  it.each([[SYNCED], [DONE], [VOIDED]])('前日の Web 行（%s）は外す', (st) => {
    expect(planRollOff([web(301, st)], TODAY).idx).toEqual([0]);
  });
  it('Excel で開いて送れた行（clientId あり）が完了・作廃になっても外す', () => {
    const rows = [row(302, { 状態: DONE }), row(303, { 状態: VOIDED })];
    expect(planRollOff(rows, TODAY).idx).toEqual([0, 1]);
  });
  it.each([[PENDING], [CHECK], [PICK], ['']])('前日でも 送っていない／人が選ぶ行（「%s」）は残す', (st) => {
    expect(planRollOff([web(304, st)], TODAY).idx).toEqual([]);
  });
  it('知らない状態の値は残す（宁可记错）', () => {
    expect(planRollOff([web(305, '印刷済')], TODAY).idx).toEqual([]);
  });
  it('完了でも 最後エラーがあれば残す', () => {
    expect(planRollOff([web(306, DONE)].map((r) => ({ ...r, 最後エラー: '409' }) as Row), TODAY).idx).toEqual([]);
  });
  it('同じ伝票に 完了 と 未同期 が混ざれば 伝票ごと残す', () => {
    expect(planRollOff([web(307, DONE), web(307, PENDING)], TODAY).idx).toEqual([]);
  });
  it('旧簿の形（完了 が大半・同期済 少し・今日の行）: 前日の Web 行は状態によらず全部外す', () => {
    const rows = [web(401, DONE), web(401, DONE), web(402, SYNCED), web(403, VOIDED), web(404, DONE), row(405, { 日付: TODAY, 状態: DONE })];
    const p = planRollOff(rows, TODAY);
    expect(p).toMatchObject({ slips: 4, idx: [0, 1, 2, 3, 4] });
  });
});

describe('#1690 線上実測後の加固（続き伝票・金額の食い違い・手で写した行）', () => {
  it('続き伝票（2 つの番号に同じ clientId）: 1 枚目が同期済でも 2 枚目が要確認なら、2 枚とも残す', () => {
    const c = { clientId: 'c-cont' };
    const rows = [...Array.from({ length: 7 }, () => row(601, c)), row(602, { ...c, 状態: CHECK })];
    expect(planRollOff(rows, TODAY).idx).toEqual([]);
  });

  it('続き伝票が全部同期済なら 2 枚とも外し、枚数は紙の枚数（2 枚）', () => {
    const c = { clientId: 'c-cont2' };
    const rows = [...Array.from({ length: 7 }, () => row(605, c)), row(606, c)];
    expect(planRollOff(rows, TODAY)).toMatchObject({ slips: 2, idx: [0, 1, 2, 3, 4, 5, 6, 7] });
  });

  it('同じ番号に clientId の違う行（手で番号を書き足した等）が混ざれば、番号でつながる伝票ごと残す', () => {
    const rows = [row(611, { clientId: 'c-a' }), row(611, { clientId: 'c-b', 状態: PENDING })];
    expect(planRollOff(rows, TODAY).idx).toEqual([]);
  });

  it('金額 ≠ 系統金額（赤の行）は残す。同じなら外す', () => {
    expect(planRollOff([row(621, { 金額: 500, 系統金額: 450 })], TODAY).idx).toEqual([]);
    expect(planRollOff([row(622, { 金額: 500, 系統金額: 500 })], TODAY).idx).toEqual([0]);
  });

  it('同期済の行を手で写して足した（伝票合計 ≠ 系統合計）: 伝票ごと残す', () => {
    // 元の 1 行 ¥500（系統合計 500）を写して 2 行に → 台帳の伝票合計は 1000
    const a = { clientId: 'c-copy', 金額: 500, 系統金額: 500, 伝票合計: 1000, 系統合計: 500 };
    expect(planRollOff([row(631, a), row(631, a)], TODAY).idx).toEqual([]);
    const b = { clientId: 'c-ok', 金額: 500, 系統金額: 500, 伝票合計: 500, 系統合計: 500 };
    expect(planRollOff([row(632, b)], TODAY).idx).toEqual([0]);
  });

  it('伝票番号が空なのに同期済の行は残す（番号の無い行は外さない）', () => {
    expect(planRollOff([row('', { clientId: 'c-nono', version: 2 })], TODAY).idx).toEqual([]);
  });
});
