import { describe, expect, it } from 'vitest';
import { decodeFieldSnapshot } from '../utils/fieldSharedWorkSnapshot';
import { fiveMeasurementSnapshotFixture } from '../utils/fieldSharedWorkSnapshot.fixtures';
import { FIELD_COPY } from './fieldCopy';
import {
  discardRisks, officeArrivals, formatKg, isFilledRow, nextWeightRow, mergeEdited, minutesSinceSent, neighbourKey, normalizeVehicleNo, paddedRows, tabChipView, rowEditable, padRowGone, padOfficeValue, overlayOwnRowCells, overwrittenCells, rememberMine, unsoundedOverwrite, rowNeedsProduct, rowUnsaved, rowWeights, sendButtonOf, sendButtonSolid, sendReadinessOf, statusLineOf, viewRowCount, FIELD_AUTO_ROWS_MAX,
  fieldRowView, gomiBlocked, gomiRow, isGomiRow, GOMI_PRODUCT_ID,
  tabFromSnapshot, tabTotals, coeditText, writtenBy, busyBy, deletedBy, vehicleLabel, vehicleNoAutoDecides, vehicleNoValid, weightCellText, withPickedProduct, withBackReviewed, keepReviewed, type FieldRow, type FieldTab, settledLocalRows,
} from './fieldModel';

const row = (over: Partial<FieldRow> = {}): FieldRow => ({
  key: 'k1', readingId: null, lineId: null, productId: '7', productName: '鉄くず',
  gross: '85.2', tare: '5.2', dustRate: '5', deduction: '3.2', ...over,
});
const tab = (over: Partial<FieldTab> = {}): FieldTab => ({
  key: 't1', workId: 'w', vehicleNo: '1234', plate: { region: '', plateClass: '', kana: '' }, rows: [row()], remark: '',
  status: 'input', dirtySinceSend: false, officeBusyRowKeys: [], officeChangedCells: [], ...over,
});

describe('重量（PC と同じ口径）', () => {
  it('ダスト引は基礎重量×率を 2 桁で丸め、正味は総重量−皮重−ダスト−重量引', () => {
    expect(rowWeights(row())).toEqual({ dustKg: 4, net: 72.8 });
  });
  it('総重量が無い行は計算しない・正味は 0 未満にしない', () => {
    expect(rowWeights(row({ gross: '' }))).toBeNull();
    expect(rowWeights(row({ gross: '10', tare: '20', dustRate: '0', deduction: '0' }))!.net).toBe(0);
  });
  it('合計は品目のある行だけ', () => {
    expect(tabTotals(tab({ rows: [row(), row({ key: 'k2', productId: null }), row({ key: 'k3', gross: '100', tare: '0', dustRate: '0', deduction: '0' })] }))).toEqual({ net: 245.6, count: 2 }); // 品名の無い行も正味には足す（品名より先に量る・10-23）・数には入れない
    expect(formatKg(1234.5)).toBe('1,234.5');
  });
  it('送れる行＝品目＋総重量', () => {
    expect(isFilledRow(row())).toBe(true);
    expect(isFilledRow(row({ productId: null }))).toBe(false);
  });
});

describe('欄の見せ方', () => {
  it('重量は小数 1 桁・細かい値はそのまま・0 は空（率は数字のまま）', () => {
    expect([weightCellText('gross', '120'), weightCellText('gross', '35.25'), weightCellText('tare', '0'), weightCellText('dustRate', '5')]).toEqual(['120.0', '35.25', '', '5']);
  });
});

describe('車番はあとで（10-26 裁定 140）', () => {
  const later = (over: Partial<FieldTab> = {}) => tab({ vehicleNo: '', ...over });
  it('空は「車番 未入力」・0 はナンバーなしのまま（別物）', () => {
    expect(vehicleLabel('', FIELD_COPY.ja)).toBe('車番 未入力');
    expect(vehicleLabel('0', FIELD_COPY.ja)).toBe('ナンバーなし');
  });
  it('車番が入るまで送れない（11-08 大王「至少得有一个车号吧」・141 を覆す）・説明は「車番を入れると送れます」', () => {
    expect(sendButtonOf(later(), true)).toEqual({ kind: 'send', enabled: false });
    expect(sendButtonOf(later({ status: 'back', dirtySinceSend: true }), true)).toEqual({ kind: 'resend', enabled: false });
    expect(sendButtonOf(later({ status: 'sent', dirtySinceSend: true }), true)).toEqual({ kind: 'resend', enabled: false });
    expect(statusLineOf(later(), true, FIELD_COPY.ja)).toEqual({ text: '車番を入れると送れます', tone: 'warn' });
    expect(statusLineOf(later({ status: 'back', dirtySinceSend: true }), true, FIELD_COPY.ja)).toEqual({ text: '車番を入れると送れます', tone: 'warn' });
    // 直す前の差し戻し・送った後・採用済みは、いつもの説明のまま（車番の札で隠さない）
    expect(statusLineOf(later({ status: 'back' }), true, FIELD_COPY.ja).tone).toBe('back');
    expect(statusLineOf(later({ status: 'sent' }), true, FIELD_COPY.ja).tone).toBe('ok');
    expect(statusLineOf(later({ status: 'lock' }), true, FIELD_COPY.ja).tone).toBe('lock');
  });
  it('車番があれば明細が無くても送れる・0（ナンバーなし）も車番あり', () => {
    expect(sendButtonOf(tab({ vehicleNo: '812', rows: [] }), true)).toEqual({ kind: 'send', enabled: true });
    expect(sendButtonOf(tab({ vehicleNo: '0', rows: [] }), true)).toEqual({ kind: 'send', enabled: true });
    expect(sendButtonOf(tab({ vehicleNo: '812', rows: [row({ gross: '' })] }), true)).toEqual({ kind: 'send', enabled: true });
    expect(sendButtonOf(tab({ vehicleNo: '0', status: 'back', rows: [] }), true)).toEqual({ kind: 'resend', enabled: true });
    expect(statusLineOf(tab({ vehicleNo: '0', rows: [] }), true, FIELD_COPY.ja).text).not.toBe('車番を入れると送れます');
  });
  it('通信が切れたら今までどおり「結果を確認」（車番の札で隠さない）', () => {
    expect(sendButtonOf(later(), false)).toEqual({ kind: 'check', enabled: true });
    expect(statusLineOf(later(), false, FIELD_COPY.ja).tone).toBe('off');
  });
  it('4 言語とも文がある', () => {
    for (const c of Object.values(FIELD_COPY)) for (const k of ['plateLater', 'plateNotYet', 'sendNeedsPlate', 'enterPlateNo'] as const) expect(c[k].length).toBeGreaterThan(0);
  });
});

describe('送信釦（D 草稿 ③⑥）', () => {
  it('入力中：車番があれば「内場へ送信」（行の中身は見ない・11-08）', () => {
    expect(sendButtonOf(tab(), true)).toEqual({ kind: 'send', enabled: true });
    expect(sendButtonOf(tab({ rows: [row({ gross: '' })] }), true)).toEqual({ kind: 'send', enabled: true });
  });
  it('送信済み：直すまで灰色、直したら「もう一度送信」', () => {
    expect(sendButtonOf(tab({ status: 'sent' }), true)).toEqual({ kind: 'send', enabled: false });
    expect(sendButtonOf(tab({ status: 'sent', dirtySinceSend: true }), true)).toEqual({ kind: 'resend', enabled: true });
  });
  it('戻り：「もう一度送信」・採用済み：押せない・オフライン：「結果を確認」', () => {
    expect(sendButtonOf(tab({ status: 'back' }), true).kind).toBe('resend');
    expect(sendButtonOf(tab({ status: 'lock' }), true).enabled).toBe(false);
    expect(sendButtonOf(tab({ status: 'lock' }), false)).toEqual({ kind: 'check', enabled: true });
  });
  it('説明の一行', () => {
    const c = FIELD_COPY.ja;
    expect(statusLineOf(tab({ status: 'sent' }), true, c).tone).toBe('ok');
    // 差し戻し: 直す前は赤の「差し戻し：…」、直したら橙の「直しました。もう一度送ってください」（D 草稿 v5）
    expect(statusLineOf(tab({ status: 'back' }), true, c)).toEqual({ text: c.lineBackShort, tone: 'back' });
    expect(statusLineOf(tab({ status: 'back', dirtySinceSend: true }), true, c)).toEqual({ text: c.lineResend, tone: 'warn' });
    expect(statusLineOf(tab({ status: 'sent', dirtySinceSend: true }), true, c)).toEqual({ text: c.lineResend, tone: 'warn' });
    expect(statusLineOf(tab(), false, c).tone).toBe('off');
  });
});

describe('差し戻しを確かめた（大王 10-24 問答卡「按过修正就能再送」）', () => {
  // 視頻 84 秒: 「修正する」→ 鍵盤に前の 695.5 → そのまま「決定」。値が同じなので「直した」にならず、削除／修正のまま送れなかった
  it('修正して決定した戻りは、値が同じでも「もう一度送信」', () => {
    const t = tab({ status: 'back', workId: 'w1' });
    const seen = withBackReviewed(t, new Set(['w1']));
    expect(seen.dirtySinceSend).toBe(true);
    expect(sendButtonOf(seen, true)).toEqual({ kind: 'resend', enabled: true });
    expect(statusLineOf(seen, true, FIELD_COPY.ja).tone).toBe('warn');
  });
  it('まだ修正を押していない戻り・別の来場・戻りでない札は変えない', () => {
    const t = tab({ status: 'back', workId: 'w1' });
    expect(withBackReviewed(t, new Set())).toBe(t);
    expect(withBackReviewed(t, new Set(['w2']))).toBe(t);
    const sent = tab({ status: 'sent', workId: 'w1' });
    expect(withBackReviewed(sent, new Set(['w1']))).toBe(sent);
  });
  it('送り直して戻りでなくなった来場は覚えを捨てる（次にまた戻されたら、もう一度確かめさせる）', () => {
    const tabs = [tab({ status: 'back', workId: 'w1' }), tab({ key: 't2', status: 'sent', workId: 'w2' })];
    expect([...keepReviewed(new Set(['w1', 'w2', 'w3']), tabs)]).toEqual(['w1']);
  });
});

describe('行と車番', () => {
  it('画面の行数まで空行で埋める・多ければ全部', () => {
    expect(paddedRows([row()], 3)).toEqual([row(), null, null]);
    expect(paddedRows([row(), row(), row()], 2)).toHaveLength(3);
  });
  it('採用済みの行は直せない・内場が入力中の行は直せる（同時編集・後から書いた方が勝つ・2.0 11-09）', () => {
    expect(rowEditable(tab({ status: 'lock' }), row())).toBe(false);
    expect(rowEditable(tab({ officeBusyRowKeys: ['k1'] }), row())).toBe(true);
    expect(rowEditable(tab(), row())).toBe(true);
  });
  it('車番は全角を半角へ・4 桁まで・0 はナンバーなし', () => {
    expect(normalizeVehicleNo('１２３４５')).toBe('1234');
    expect(vehicleNoValid('0')).toBe(true);
    expect(vehicleNoValid('')).toBe(false);
  });
});

describe('スナップショット → タブ', () => {
  const snap = () => decodeFieldSnapshot(fiveMeasurementSnapshotFixture());
  it('確定した読取を行にし、五項の原値をそのまま持つ', () => {
    const t = tabFromSnapshot(snap(), () => '鉄くず', null, null);
    expect(t.rows).toHaveLength(1);
    expect(t.rows[0]).toMatchObject({ productName: '鉄くず', gross: '85.2', tare: '5.2', dustRate: '5', deduction: '3.2' });
    expect(rowWeights(t.rows[0])!.net).toBe(72.8);
    expect(t.status).toBe('input');
  });
  it('外場部分が complete なら送信済み・どれかの行が CORE_LOCKED なら採用済み', () => {
    const s = snap();
    s.fieldState.fieldPart.status = 'complete';
    expect(tabFromSnapshot(s, () => 'x', null, null).status).toBe('sent');
    s.fieldState.sourceStates = s.fieldState.sourceStates.map((x) => ({ ...x, coreGate: 'CORE_LOCKED' as const }));
    expect(tabFromSnapshot(s, () => 'x', null, null).status).toBe('lock');
  });
  it('「内場が変更」は内場が借りを持つ行の差分だけ（自分の書き込みは光らせない）', () => {
    const s = snap();
    const before = tabFromSnapshot(s, () => '鉄くず', null, 'me');
    const edited = { ...before, rows: before.rows.map((r) => ({ ...r, gross: '90' })) };
    expect(tabFromSnapshot(s, () => '鉄くず', edited, 'me').officeChangedCells).toEqual([]);
    const lineId = before.rows[0].lineId!;
    s.kernel.result.leases = [{ lineId, held: true, holderRef: 'office-pc', expiresAtMs: 1 }];
    const t = tabFromSnapshot(s, () => '鉄くず', edited, 'me');
    expect(t.officeChangedCells).toEqual([`${before.rows[0].key}:gross`]);
    expect(t.officeBusyRowKeys).toEqual([before.rows[0].key]);
  });
});

describe('車番 0 の見せ方', () => {
  it('0 は「ナンバーなし」（四語）・それ以外は番号のまま', () => {
    expect(vehicleLabel('0', FIELD_COPY.ja)).toBe('ナンバーなし');
    expect(vehicleLabel('0', FIELD_COPY.en)).toBe('No plate');
    expect(vehicleLabel('1234', FIELD_COPY.ja)).toBe('1234');
  });
});

describe('mergeEdited（#983 Codex P1：変えた欄だけ最新の行へ重ねる）', () => {
  const base: FieldRow = { key: 'a', readingId: 'a', lineId: 'L-a', productId: '1', productName: '込銅', gross: '120', tare: '0', dustRate: '0', deduction: '0' };
  it('外場が変えた欄は外場の値、変えていない欄は内場の新しい値', () => {
    const latest = { ...base, tare: '5', dustRate: '3' };
    expect(mergeEdited(latest, base, { ...base, gross: '130' })).toEqual({ ...latest, gross: '130' });
  });
  it('品目を変えたら品名も一緒に替わる', () => {
    expect(mergeEdited(base, base, { ...base, productId: '2', productName: '鉄' })).toMatchObject({ productId: '2', productName: '鉄' });
  });
  it('何も変えていなければ latest そのもの（同じ参照）を返す', () => {
    const latest = { ...base, tare: '5' };
    expect(mergeEdited(latest, base, { ...base })).toBe(latest);
  });
});

describe('品名より先に重量（大王 10-23）', () => {
  const r = (o: Partial<FieldRow>): FieldRow => ({ key: 'k', readingId: null, lineId: null, productId: null, productName: '', gross: '', tare: '0', dustRate: '', deduction: '', ...o }); // 端末で足した行と同じ（ダスト・重量引は未入力＝空）
  const p = { id: 'p1', name: 'アルミ缶', defaultDustRate: '5', defaultDeduction: '2' };
  it('rowNeedsProduct: 品名が無く何か打ってある行だけ', () => {
    expect(rowNeedsProduct(r({}))).toBe(false);
    expect(rowNeedsProduct(r({ gross: '80' }))).toBe(true);
    expect(rowNeedsProduct(r({ deduction: '3' }))).toBe(true);
    expect(rowNeedsProduct(r({ gross: '80', productId: 'p1' }))).toBe(false);
  });
  it('rowUnsaved: 品名も総重量もあるのに読取が無い行だけ（8606 2026-10-25）', () => {
    expect(rowUnsaved(r({ productId: 'p1', gross: '5.5' }))).toBe(true);
    expect(rowUnsaved(r({ productId: 'p1', gross: '5.5', readingId: 'rd1', lineId: 'ln1' }))).toBe(false);
    expect(rowUnsaved(r({ gross: '5.5' }))).toBe(false); // 品名待ちは rowNeedsProduct の側
    expect(rowUnsaved(r({ productId: 'p1' }))).toBe(false);
  });
  it('withPickedProduct: 先に打ったダスト・重量引は残し、打っていなければ品目の既定', () => {
    expect(withPickedProduct(r({ gross: '80', dustRate: '3' }), p)).toMatchObject({ productId: 'p1', dustRate: '3', deduction: '2' });
    expect(withPickedProduct(r({ gross: '80', dustRate: '', deduction: '' }), p)).toMatchObject({ dustRate: '5', deduction: '2' });
    // 明示して決定した 0 は品目の既定（5%・2kg）で上書きしない（Codex #1064 指摘）
    expect(withPickedProduct(r({ gross: '100', dustRate: '0', deduction: '0' }), p)).toMatchObject({ dustRate: '0', deduction: '0' });
    // 既定の無い品目で未入力のままなら 0（空のまま後端へ送らない）
    expect(withPickedProduct(r({ gross: '80', dustRate: '', deduction: '' }), { ...p, defaultDustRate: null, defaultDeduction: null })).toMatchObject({ dustRate: '0', deduction: '0' });
    // 品目を替えたときは今まで通り新しい品目の既定
    expect(withPickedProduct(r({ productId: 'p0', dustRate: '3', deduction: '1' }), p)).toMatchObject({ dustRate: '5', deduction: '2' });
  });
});

describe('削除・札・隣のタブ（D 草稿 v5・大王 10-23 選 B）', () => {
  const c = FIELD_COPY.ja;
  const T0 = Date.parse('2026-10-23T10:00:00+09:00');
  const min = 60_000;

  it('タブの札：入力中 灰・送信済み 緑・直した 橙「再送待ち」・送信から 20 分で橙「20分以上未処理」・差し戻し 赤', () => {
    expect(tabChipView(tab(), T0, c)).toEqual({ text: c.stInput, tone: 'gray' });
    expect(tabChipView(tab({ status: 'new' }), T0, c)).toEqual({ text: c.stNew, tone: 'gray' });
    expect(tabChipView(tab({ status: 'sent', sentAtMs: T0 - 19 * min }), T0, c)).toEqual({ text: c.stSent, tone: 'green' });
    expect(tabChipView(tab({ status: 'sent', sentAtMs: T0 - 20 * min }), T0, c)).toEqual({ text: c.stStale, tone: 'orange' });
    expect(tabChipView(tab({ status: 'sent', sentAtMs: T0 - 40 * min, dirtySinceSend: true }), T0, c)).toEqual({ text: c.stResend, tone: 'orange' });
    expect(tabChipView(tab({ status: 'sent', sentAtMs: null }), T0, c)).toEqual({ text: c.stSent, tone: 'green' }); // 旧い後端（時刻なし）は緑のまま
    expect(tabChipView(tab({ status: 'back' }), T0, c)).toEqual({ text: c.stBack, tone: 'red' });
    expect(tabChipView(tab({ status: 'lock' }), T0, c).tone).toBe('lock');
  });

  it('送信からの分は「送信済みで直していない」ときだけ', () => {
    expect(minutesSinceSent(tab({ status: 'sent', sentAtMs: T0 - 23 * min - 59_000 }), T0)).toBe(23);
    expect(minutesSinceSent(tab({ status: 'sent', sentAtMs: T0 - 5 * min, dirtySinceSend: true }), T0)).toBeNull();
    expect(minutesSinceSent(tab({ status: 'back', sentAtMs: T0 - 5 * min }), T0)).toBeNull();
    expect(minutesSinceSent(tab({ status: 'sent', sentAtMs: T0 + min }), T0)).toBe(0); // 時計のずれで負にしない
  });

  it('🔴 削除の ⚠ は有るものだけ：品目・送信済み・内場で開いている・20 分未処理・差し戻し／無ければ空', () => {
    expect(discardRisks(tab({ rows: [] }), T0, c)).toEqual([]);
    expect(discardRisks(tab({ rows: [row(), row({ key: 'k2' })] }), T0, c)).toEqual(['入力した 2 品目があります']);
    expect(discardRisks(tab({ status: 'sent', sentAtMs: T0 - 23 * min, pcOpened: true }), T0, c))
      .toEqual(['入力した 1 品目があります', '内場へ送信済みです', '内場で開かれました', '送信から 23 分、内場でまだ処理されていません']);
    expect(discardRisks(tab({ status: 'back', rows: [] }), T0, c)).toEqual(['内場から差し戻されています']);
    // 送ってから差し戻された（送信時刻が残っている）ときも「送信済み」とは言わない
    expect(discardRisks(tab({ status: 'back', rows: [], sentAtMs: T0 - 5 * min }), T0, c)).toEqual(['内場から差し戻されています']);
    // ちょうど 20 分で「まだ処理されていません」を言う（境界）
    expect(discardRisks(tab({ status: 'sent', rows: [], sentAtMs: T0 - 20 * min }), T0, c))
      .toEqual(['内場へ送信済みです', '送信から 20 分、内場でまだ処理されていません']);
    // 送ってから直している（入力中へ戻ったように見えても）送った事実は残す
    expect(discardRisks(tab({ rows: [], sentAtMs: T0 - min }), T0, c)).toEqual(['内場へ送信済みです']);
  });

  it('内場から回ってきた来場（origin PC・D 草稿 7ZMZzo7fqxi1DYqiDz9zd4）：入力中・新規の札は「内場から」、送信後は従来どおり', () => {
    expect(tabChipView(tab({ fromOffice: true }), T0, c)).toEqual({ text: c.stFromOffice, tone: 'office' });
    expect(tabChipView(tab({ fromOffice: true, status: 'new' }), T0, c)).toEqual({ text: c.stFromOffice, tone: 'office' });
    expect(tabChipView(tab({ fromOffice: true, status: 'sent', sentAtMs: T0 }), T0, c)).toEqual({ text: c.stSent, tone: 'green' });
    expect(tabChipView(tab({ fromOffice: true, status: 'back' }), T0, c).tone).toBe('red');
  });

  it('🔴 内場から回ってきた来場の削除は「伝票は内場に残ります」を先頭に・「内場で開かれました」は言わない', () => {
    expect(discardRisks(tab({ fromOffice: true, pcOpened: true, rows: [] }), T0, c)).toEqual([c.riskOfficeKept]);
    expect(discardRisks(tab({ fromOffice: true, pcOpened: true }), T0, c)).toEqual([c.riskOfficeKept, '入力した 1 品目があります']);
  });

  it('内場からの到着：最初の一覧は覚えるだけ・初めて見えた内場からの来場を 1 つ・外場の新規や 2 回目は鳴らさない', () => {
    const seen = { current: null as Set<string> | null };
    expect(officeArrivals(seen, [{ workId: 'a', vehicleNo: '1', fromOffice: true }])).toBeNull();
    expect(officeArrivals(seen, [{ workId: 'a', vehicleNo: '1', fromOffice: true }, { workId: 'b', vehicleNo: '2' }])).toBeNull();
    expect(officeArrivals(seen, [{ workId: 'c', vehicleNo: '4260', fromOffice: true }, { workId: null, vehicleNo: '9' }])?.vehicleNo).toBe('4260');
    expect(officeArrivals(seen, [{ workId: 'c', vehicleNo: '4260', fromOffice: true }])).toBeNull();
  });

  it('消えたタブの隣：右、無ければ左、無ければ null', () => {
    const ts = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
    expect(neighbourKey(ts, 'b')).toBe('c');
    expect(neighbourKey(ts, 'c')).toBe('b');
    expect(neighbourKey([{ key: 'a' }], 'a')).toBeNull();
    expect(neighbourKey(ts, 'zz')).toBe('a');
  });

  it('4 言語とも新しい文言が空でなく、差し込みの印を持つ', () => {
    for (const x of Object.values(FIELD_COPY)) {
      for (const k of ['stResend', 'stStale', 'lineResend', 'lineBackShort', 'fix', 'riskSent', 'riskOpened', 'riskBack', 'discardPlain', 'skipConfirm', 'confirmBeforeDelete', 'rowAskNo'] as const) expect(x[k]).toMatch(/\S/);
      expect(x.riskItems).toContain('{n}');
      expect(x.riskStale).toContain('{min}');
      expect(x.deletedToast).toContain('{n}');
      expect(x.adminDeletedToast).toContain('{n}');
      expect(x.officeClosedToast).toContain('{n}');
      expect(x.slipToast).toContain('{no}');
      expect(x.rowAsk).toContain('{name}');
    }
  });
});

describe('settledLocalRows（書けなかった行を後端が別の道で記録した・#1115）', () => {
  const back = { key: 'R1', readingId: 'R1', lineId: 'L1', productId: '3', productName: 'アルミ缶', gross: '5.5', tare: '0', dustRate: '0', deduction: '0' };
  const local = { key: 'n:1', readingId: null, lineId: null, productId: '3', productName: 'アルミ缶', gross: '5.50', tare: '', dustRate: '', deduction: '', attempt: 'R1' };
  it('試した読取が同じ品目・同じ重量（空は 0）で記録されていればその行', () => {
    expect(settledLocalRows([back], [local])).toEqual(['n:1']);
  });
  it('値・品目が違う／試した読取が無い／別の読取 なら外さない', () => {
    expect(settledLocalRows([back], [{ ...local, gross: '4' }])).toEqual([]);
    expect(settledLocalRows([back], [{ ...local, deduction: '1' }])).toEqual([]);
    expect(settledLocalRows([back], [{ ...local, tare: '1' }])).toEqual([]); // 皮重だけ直した
    expect(settledLocalRows([back], [{ ...local, dustRate: '5' }])).toEqual([]); // ダスト率だけ直した
    expect(settledLocalRows([back], [{ ...local, productId: '1' }])).toEqual([]);
    expect(settledLocalRows([back], [{ ...local, attempt: null }])).toEqual([]);
    expect(settledLocalRows([back], [{ ...local, attempt: 'R2' }])).toEqual([]);
  });
});

describe('次に押す重量の格（裁定 122 ③・D 草稿 GRNvKW4 C＋③）', () => {
  const yes = () => true;
  it('総重量が空の最初の行・品名の無い行でも指す', () => {
    expect(nextWeightRow([row(), row({ key: 'k2', gross: '', productId: null, productName: '' }), null], yes)).toBe(1);
  });
  it('全部の行に総重量があれば最初の空行（押せるとき）', () => {
    expect(nextWeightRow([row(), null, null], yes)).toBe(1);
    expect(nextWeightRow([row(), null], (r) => r !== null)).toBe(-1);
  });
  it('0 や空白だけの総重量はまだ空と数える', () => {
    expect(nextWeightRow([row({ gross: '0' }), null], yes)).toBe(0);
    expect(nextWeightRow([row({ gross: ' ' }), null], yes)).toBe(0);
  });
  it('押せない行（内場が入力中など）は飛ばす', () => {
    const busy = row({ key: 'b', gross: '' });
    expect(nextWeightRow([busy, row({ key: 'k2', gross: '' })], (r) => r?.key !== 'b')).toBe(1);
  });
  it('指す所が無ければ -1・一か所だけ', () => {
    expect(nextWeightRow([row(), row({ key: 'k2' })], yes)).toBe(-1);
    expect(nextWeightRow([], yes)).toBe(-1);
  });
});

describe('下の一言は 4 つの短い文だけ（紙のメモ版 ③・裁定〔仮番〕11-12「照这 4 句」）', () => {
  const c = FIELD_COPY.ja;
  const blankR = (key: string, over: Partial<FieldRow> = {}) => row({ key, productId: null, productName: '', gross: '', tare: '0', dustRate: '', deduction: '', ...over });
  it('上から最初に足りない所を、行番号を付けずに言う：品名だけの行＝重さ・重さだけの行＝品名（259 ⑥ の「N 行目：…」を覆す）', () => {
    expect(sendReadinessOf([row(), row({ key: 'k2', gross: '' }), blankR('k3', { gross: '50' })])).toEqual({ kind: 'missGross', row: 2 });
    expect(sendReadinessOf([row(), blankR('k2', { gross: '50' }), row({ key: 'k3', gross: '' })])).toEqual({ kind: 'missProduct', row: 2 });
    expect(statusLineOf(tab({ rows: [row(), row({ key: 'k2', gross: '' })] }), true, c)).toEqual({ text: '重さを入れてください', tone: 'warn' });
    expect(statusLineOf(tab({ rows: [blankR('k1', { gross: '50' })] }), true, c)).toEqual({ text: '品名を選んでください', tone: 'warn' });
  });
  it('何も打っていない空行は数えない。そろえば「できました。送信してください」（青・句の切れ目で 2 行・合計は言わない）', () => {
    const rows = [row(), row({ key: 'k2', gross: '100', tare: '0', dustRate: '0', deduction: '0' }), blankR('k3')];
    expect(sendReadinessOf(rows)).toEqual({ kind: 'ready', count: 2, net: 172.8 });
    expect(statusLineOf(tab({ rows }), true, c)).toEqual({ text: 'できました。\n送信してください', tone: 'ready' });
    expect(statusLineOf(tab({ rows }), true, c).text).not.toMatch(/kg|品目|行目/);
  });
  it('4 語とも 4 文がそろい、どれも「行目」「総重量」と言わない（車番は「あとで」の話をしない＝釦は車番の鍵盤に在る）', () => {
    for (const l of ['ja', 'zh', 'en', 'vi'] as const) {
      const k = FIELD_COPY[l];
      for (const t of [k.hintPlate, k.hintProduct, k.hintWeight, k.hintReady]) {
        expect(t.length).toBeGreaterThan(0);
        expect(t).not.toMatch(/行目|総重量|あとで|\{/);
      }
    }
    expect([c.hintPlate, c.hintProduct, c.hintWeight, c.hintReady]).toEqual(['車番を入れてください', '品名を選んでください', '重さを入れてください', 'できました。\n送信してください']);
  });
  it('何も入っていなければ「品名を選んでください」・送った後／差し戻し／切れた間はこれまでどおり', () => {
    expect(sendReadinessOf([blankR('k1')])).toBeNull();
    expect(statusLineOf(tab({ rows: [] }), true, c)).toEqual({ text: c.hintProduct, tone: 'plain' });
    expect(statusLineOf(tab({ status: 'sent', rows: [row({ gross: '' })] }), true, c).tone).toBe('ok');
    expect(statusLineOf(tab({ rows: [row({ gross: '' })] }), false, c).tone).toBe('off');
  });
});

describe('送信の釦の色（紙のメモ版 ④）: 押せるかは今までどおり（249）・実心の青は最後の一歩だけ', () => {
  const blank = (key: string) => row({ key, productId: null, productName: '', gross: '', tare: '0', dustRate: '', deduction: '' });
  it('入力中: 全部そろった時だけ実心。足りない行があれば押せても縁だけ', () => {
    const ready = tab({ rows: [row(), blank('k2')] });
    const half = tab({ rows: [row(), row({ key: 'k2', gross: '' })] });
    expect(sendButtonOf(ready, true).enabled).toBe(true);
    expect(sendButtonSolid(ready, sendButtonOf(ready, true))).toBe(true);
    expect(sendButtonOf(half, true).enabled).toBe(true);
    expect(sendButtonSolid(half, sendButtonOf(half, true))).toBe(false);
  });
  it('押せない釦は実心にしない・再送信（差し戻しを直した）は押せれば実心', () => {
    const none = tab({ vehicleNo: '', rows: [row()] });
    expect(sendButtonSolid(none, { kind: 'send', enabled: false })).toBe(false);
    const back = tab({ status: 'back', dirtySinceSend: true, rows: [row({ gross: '' })] });
    expect(sendButtonSolid(back, { kind: 'resend', enabled: true })).toBe(true);
  });
  it('欠けを見て縁だけにするのは「入力中」の札だけ（A #1613 追い R4）: 入力中でない札は押せれば欠けがあっても実心', () => {
    // 今の sendButtonOf では「押せる send」は入力中にしか出ない（送信済みで未変更は押せない・直せば resend）。
    // ここは sendButtonSolid の約束そのものを釘付けする —— 札の条件を外すと、将来 sendButtonOf が
    // 入力中以外で押せる send を返した日に、確認・再送の札が黙って縁だけになる
    const half = [row(), row({ key: 'k2', gross: '' })];
    for (const status of ['sent', 'back'] as const) {
      expect(sendButtonSolid(tab({ status, rows: half }), { kind: 'send', enabled: true })).toBe(true);
    }
    // 陽性対照: 同じ行・同じ釦でも入力中なら縁だけ
    expect(sendButtonSolid(tab({ status: 'input', rows: half }), { kind: 'send', enabled: true })).toBe(false);
  });
});

describe('自動の空行は 7 行まで（外場改動清单 第 7 条）', () => {
  it('画面の行数はそのまま・埋まったら空行 1 つ・7 行に達したら足さない・押せない間は足さない', () => {
    expect(FIELD_AUTO_ROWS_MAX).toBe(7);
    expect(viewRowCount(3, 6, true)).toBe(6);
    expect(viewRowCount(6, 6, true)).toBe(7);
    expect(viewRowCount(7, 6, true)).toBe(7);
    expect(viewRowCount(9, 6, true)).toBe(9);
    expect(viewRowCount(6, 6, false)).toBe(6);
  });
});

describe('車番の鍵盤の一言（外場改動清单 第 9 条）', () => {
  it('「0 を打て」と言わない・「あとで」へ案内する（4 語とも）', () => {
    expect(FIELD_COPY.ja.lineNew).toBe('車番を入れてください（わからない時は『あとで』）');
    for (const l of ['ja', 'zh', 'en', 'vi'] as const) expect(FIELD_COPY[l].lineNew).not.toMatch(/0/);
  });
});

describe('ゴミの行（外場ゴミ 案 1・D 草稿 3DUeBkSRfLW89pU7cvmnpo）', () => {
  const c = FIELD_COPY.ja;
  const gomi = (key: string, gross: string, tare = '') => ({ ...gomiRow(key), gross, tare });
  it('予約の品目 gomi・ダスト／重量引は 0・品名は「ゴミ」', () => {
    expect(GOMI_PRODUCT_ID).toBe('gomi');
    expect(gomiRow('g1')).toMatchObject({ productId: 'gomi', productName: 'ゴミ', dustRate: '0', deduction: '0', gross: '', readingId: null });
    expect(isGomiRow(gomiRow('g1'))).toBe(true);
    expect(isGomiRow(row())).toBe(false);
  });
  it('皮重が総重量以上なら止める（正味 0 以下は後端が断る）。総重量が無い・皮重が小さい・品目の行は止めない', () => {
    expect(gomiBlocked(gomi('g', '30', '30'))).toBe(true);
    expect(gomiBlocked(gomi('g', '30', '40'))).toBe(true);
    expect(gomiBlocked(gomi('g', '30', '29.9'))).toBe(false);
    expect(gomiBlocked(gomi('g', '30'))).toBe(false);
    expect(gomiBlocked(gomi('g', '', '5'))).toBe(false);
    expect(gomiBlocked(row({ gross: '10', tare: '20' }))).toBe(false);
  });
  it('止めたゴミの行は書き直す行に数えない（送らない）。普通のゴミの行は書く', () => {
    expect(rowUnsaved(gomi('g', '30', '40'))).toBe(false);
    expect(rowUnsaved(gomi('g', '30', '5'))).toBe(true);
  });
  it('重量の合計・品目の数に入れない。ゴミだけでも車番があれば送れる（11-08「有车号就能送」が 166 の「ゴミだけでは送れない」を覆す）', () => {
    expect(tabTotals(tab({ rows: [row(), gomi('g', '100')] }))).toEqual({ net: 72.8, count: 1 });
    expect(isFilledRow(gomi('g', '100'))).toBe(false);
    expect(sendButtonOf(tab({ rows: [gomi('g', '100')] }), true).enabled).toBe(true);
    expect(sendButtonOf(tab({ vehicleNo: '', rows: [gomi('g', '100')] }), true).enabled).toBe(false);
    expect(sendReadinessOf([gomi('g', '100')])).toBeNull();
  });
  it('総重量の無いゴミの行は「総重量がまだ」と言わない。行の番号は品目の行だけで数える', () => {
    expect(sendReadinessOf([row(), gomi('g', '')])).toEqual({ kind: 'ready', count: 1, net: 72.8 });
    expect(sendReadinessOf([gomi('g', '50'), row({ key: 'k2', gross: '' })])).toEqual({ kind: 'missGross', row: 1 });
  });
  it('皮重が総重量以上のゴミは赤字で言うが、送信は止めない', () => {
    const rows = [row(), gomi('g', '30', '40')];
    expect(sendReadinessOf(rows)).toEqual({ kind: 'gomiBlocked' });
    expect(statusLineOf(tab({ rows }), true, c)).toEqual({ text: c.gomiBlocked, tone: 'warn' });
    expect(sendButtonOf(tab({ rows }), true).enabled).toBe(true);
  });
  it('ゴミは最下段：品目の行 → 空行 → ゴミ。空行はゴミの分だけ減らす（表の高さは同じ）・7 行に数えない', () => {
    const g = gomi('g', '30');
    const v = fieldRowView([g, row({ key: 'a' }), row({ key: 'b' })], 5, true);
    expect(v.map((r) => r?.key ?? null)).toEqual(['a', 'b', null, null, 'g']);
    const seven = Array.from({ length: 7 }, (_, i) => row({ key: `r${i}` }));
    const v7 = fieldRowView([...seven, g], 5, true);
    expect(v7.map((r) => r?.key ?? null)).toEqual([...seven.map((r) => r.key), 'g']); // 品目 7 行で空行は足さない・ゴミは 8 行目
    const v6 = fieldRowView([...seven.slice(0, 6), g], 5, true);
    expect(v6.map((r) => r?.key ?? null)).toEqual([...seven.slice(0, 6).map((r) => r.key), null, 'g']); // 品目 6 行なら空行 1 つ
  });
});

describe('同時編集（2.0 11-09 ②）', () => {
  const r = (over: Partial<FieldRow> = {}): FieldRow => ({ key: 'r:a', readingId: 'a', lineId: 'L', productId: 'p1', productName: '', gross: '100', tare: '0', dustRate: '0', deduction: '0', ...over });
  it('鍵盤を開いた行が後端から消えた＝内場が消した（開いた来場のままの時だけ・端末だけの行は数えない）', () => {
    const t = tab({ rows: [] });
    expect(padRowGone({ tabKey: t.key, readingId: 'a' }, t)).toBe(true);
    expect(padRowGone({ tabKey: t.key, readingId: 'a' }, tab({ rows: [r()] }))).toBe(false);
    expect(padRowGone({ tabKey: 'other', readingId: 'a' }, t)).toBe(false);
    expect(padRowGone({ tabKey: t.key, readingId: null }, t)).toBe(false);
    expect(padRowGone(null, t)).toBe(false);
    expect(padRowGone({ tabKey: t.key, readingId: 'a' }, null)).toBe(false);
  });
  it('鍵盤を開いている格を内場が変えた: 開いた時と違う後端の値を返す（同じ・行が無い・端末だけの行は null）', () => {
    const opened = r({ gross: '100' });
    expect(padOfficeValue(opened, 'gross', [r({ gross: '120' })])).toBe('120');
    expect(padOfficeValue(opened, 'gross', [r({ gross: '100', tare: '5' })])).toBeNull();
    expect(padOfficeValue(opened, 'gross', [])).toBeNull();
    expect(padOfficeValue(r({ readingId: null, key: 'n1' }), 'gross', [r({ key: 'n1', readingId: null, gross: '9' })])).toBeNull();
  });
  it('被盖: 自分が最後に書いた値と後端の値が違う格だけ（一度きり・自分の回声は数えない）', () => {
    const mine = new Map<string, string>([['a:gross', '100'], ['a:tare', '5']]);
    expect(overwrittenCells(mine, [r({ gross: '100', tare: '5' })])).toEqual([]);
    expect(overwrittenCells(mine, [r({ gross: '130', tare: '5' })])).toEqual(['r:a:gross']);
    // 一度知らせたら覚えを後端の値へ替える＝同じ上書きで二度鳴らない
    expect(overwrittenCells(mine, [r({ gross: '130', tare: '5' })])).toEqual([]);
    expect(mine.get('a:gross')).toBe('130');
    // 行が消えた格は知らせない（消えた方は別の札）・覚えは捨てる
    expect(overwrittenCells(mine, [])).toEqual([]);
    expect(mine.size).toBe(0);
  });
  it('被盖の音: まだ鳴らしていない番号があれば一番新しい番号・何タブあっても 1 回', () => {
    expect(unsoundedOverwrite([{}, { officeOverwrote: null }], 0)).toBeNull();
    expect(unsoundedOverwrite([{ officeOverwrote: { seq: 2, cells: ['a'] } }, { officeOverwrote: { seq: 3, cells: ['b'] } }], 1)).toBe(3);
    expect(unsoundedOverwrite([{ officeOverwrote: { seq: 3, cells: ['b'] } }], 3)).toBeNull();
  });
  it('自分が書いた格を覚える: 直した格だけ（直していない格は内場の物なので覚えない）', () => {
    const mine = new Map<string, string>();
    rememberMine(mine, r({ gross: '100', tare: '0' }), r({ gross: '110', tare: '0' }));
    expect([...mine]).toEqual([['a:gross', '110']]);
    rememberMine(mine, r({ productId: 'p1' }), r({ productId: 'p2' }));
    expect(mine.get('a:product')).toBe('p2');
    rememberMine(mine, null, r({ key: 'r:b', readingId: 'b', gross: '50' }));
    expect(mine.get('b:gross')).toBe('50');
    expect(mine.get('b:tare')).toBeUndefined();
  });
});

describe('overlayOwnRowCells（送る直前の最新へ外場が直した格だけ重ねる・11-09 ②）', () => {
  const base = (o: Partial<FieldRow> = {}): FieldRow => ({ key: 'k', readingId: 'r1', lineId: 'l1', productId: '101', productName: 'アルミ', gross: '100', tare: '0', dustRate: '0', deduction: '0', ...o });
  it('🔴 外場が直した総重量だけ外場の値・画面に出ていなかった内場の重量引は最新のまま', () => {
    expect(overlayOwnRowCells(base({ gross: '130' }), base(), base({ deduction: '5' }))).toMatchObject({ gross: '130', deduction: '5' });
  });
  it('書き方違い（100.0）は直していない・品目は名前ごと最新', () => {
    const out = overlayOwnRowCells(base({ gross: '100.0' }), base(), base({ gross: '140', productId: '102', productName: '銅' }));
    expect(out).toMatchObject({ gross: '140', productId: '102', productName: '銅' });
  });
  it('画面の行・最新が無ければそのまま', () => {
    const row = base({ gross: '130' });
    expect(overlayOwnRowCells(row, undefined, base({ deduction: '5' }))).toBe(row);
    expect(overlayOwnRowCells(row, base(), undefined)).toBe(row);
  });
});

describe('同時編集の「誰が」（大王 11-10 卡答 A）', () => {
  const by = { written: ['r1'], busyLines: ['L1'], deleted: ['r9'] };
  it('byField に在る読取・行だけ外場・無い／旧い後端（byField 無し）・端末だけの行は内場', () => {
    expect(writtenBy({ byField: by }, 'r1')).toBe('field');
    expect(writtenBy({ byField: by }, 'r2')).toBe('office');
    expect(writtenBy({ byField: by }, null)).toBe('office');
    expect(writtenBy({}, 'r1')).toBe('office');
    expect(writtenBy(null, 'r1')).toBe('office');
    expect(busyBy({ byField: by }, 'L1')).toBe('field');
    expect(busyBy({ byField: by }, 'r1')).toBe('office');
    expect(deletedBy({ byField: by }, 'r9')).toBe('field');
    expect(deletedBy({ byField: by }, 'r1')).toBe('office');
  });
  it('4 か国語とも外場の言い方が在り、内場の言い方と違う（{v} も残す）', () => {
    for (const lang of ['ja', 'zh', 'en', 'vi'] as const) {
      const c = FIELD_COPY[lang];
      for (const k of ['busy', 'changed', 'coeditStopped', 'padOfficeValue', 'padRowGone'] as const) {
        expect(coeditText(c, k, 'office')).toBe(c[k]);
        expect(coeditText(c, k, 'field')).toBeTruthy();
        expect(coeditText(c, k, 'field')).not.toBe(c[k]);
      }
      expect(coeditText(c, 'padOfficeValue', 'field')).toContain('{v}');
    }
  });
});

describe('車番は 4 桁目で自動決定（手套版・大王 11-10 Q2）', () => {
  const typed = (before: string, key: string) => vehicleNoAutoDecides(before, normalizeVehicleNo(before + key));
  it('🔴 4 桁目を打った時だけ進む（1〜3 桁は「決定」を押す）', () => {
    expect([typed('', '8'), typed('8', '8'), typed('88', '7'), typed('887', '1')]).toEqual([false, false, false, true]);
    expect(typed('088', '7')).toBe(true);
  });
  it('🔴 0（ナンバーなし）は自動で進めない —— 0000 も同じ（「決定」を押す）', () => {
    expect(typed('', '0')).toBe(false);
    expect(typed('000', '0')).toBe(false);
  });
  it('もう 4 桁ある所へ打っても（5 桁目は入らない）・⌫ で減らしても進めない', () => {
    expect(typed('8871', '5')).toBe(false);
    expect(vehicleNoAutoDecides('8871', '887')).toBe(false);
    expect(vehicleNoAutoDecides('8871', '8871')).toBe(false);
  });
});
