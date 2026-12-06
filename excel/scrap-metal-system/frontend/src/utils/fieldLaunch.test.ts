import { describe, expect, it } from 'vitest';
import {
  canReturnToField, decodeFieldLaunchReply, fieldBandStateOf, fieldClock, fieldLaunchErrorCode, fieldWorkPatchOf,
  fieldReturnFaceOf, fieldReturnLabelCell, fieldWorkSyncPatchOf, isFieldReturned, markFieldWorkPrinted, mergeReturnMarks,
  needsFieldPrintMark, tracksReturnChanges, type FieldLaunchExtra,
  FIELD_UNREACHABLE_MS, fieldBandFaceOf, fieldBandOffersReturn, fieldForcedMarkUnsent, fieldReturnStuckOf, fieldTopLineShown,
  forcedWhileReturnedPatch, isFieldDeleted, pcTouchedFieldTab, fieldWorkToMarkOnPrint,
} from './fieldLaunch';
import { FIELD_ROW_KEY_PREFIX, type FieldReadingPatch } from './fieldOrderTabs';
import type { FieldWorkRef, SlipFormItem } from '../types';

const extra = (over: Partial<FieldLaunchExtra> = {}): FieldLaunchExtra => ({
  workId: 'w1', lifecycle: 'open', atCursor: { epoch: 1, seq: 3 }, fieldStatus: 'complete',
  remark: null, returned: null, lastReturn: null, printed: null, ...over,
});
const fw = (over: Partial<FieldWorkRef> = {}): FieldWorkRef => ({ workId: 'w1', shiftId: 's1', ...over });
const err = (code: string, asString = false) => ({ response: { data: asString ? JSON.stringify({ error: { code } }) : { error: { code } } } });

describe('fieldLaunch（内場側の外場上線前 3 口）', () => {
  it('返事の形（wireVersion・kind・result）が違えば FIELD_LAUNCH_INVALID で落とす。文字列の JSON も読む', () => {
    const ok = { wireVersion: 'field-launch/1', kind: 'return', result: { workId: 'w1' } };
    expect(decodeFieldLaunchReply(ok, 'return')).toEqual({ workId: 'w1' });
    expect(decodeFieldLaunchReply(JSON.stringify(ok), 'return')).toEqual({ workId: 'w1' });
    expect(() => decodeFieldLaunchReply(ok, 'markPrinted')).toThrow('FIELD_LAUNCH_INVALID');
    expect(() => decodeFieldLaunchReply({ ...ok, wireVersion: 'field-launch/0' }, 'return')).toThrow('FIELD_LAUNCH_INVALID');
    expect(() => decodeFieldLaunchReply({ ...ok, result: null }, 'return')).toThrow('FIELD_LAUNCH_INVALID');
    expect(() => decodeFieldLaunchReply('<html>', 'return')).toThrow('FIELD_LAUNCH_INVALID');
  });

  it('付帯事実 → 札: メモ・開いている戻し・印刷。再送信は「最後の戻しが RESENT で、いま開いた戻しが無い」ときだけ', () => {
    expect(fieldWorkPatchOf(extra())).toEqual({ remark: null, returnedAt: null, resentAt: null, returnFieldTouched: false, fieldSent: true });   // 印刷済みは消さない（キー自体を出さない）
    expect(fieldWorkPatchOf(extra({ remark: { text: '雨で濡れ', version: 2, updatedAtMs: 5 } })).remark).toBe('雨で濡れ');
    expect(fieldWorkPatchOf(extra({ returned: { returnId: 'r2', returnedAtMs: 100 } })).returnedAt).toBe(100);
    const resent = { returnId: 'r1', returnedAtMs: 50, endedKind: 'RESENT', endedAtMs: 80 };
    expect(fieldWorkPatchOf(extra({ lastReturn: resent })).resentAt).toBe(80);
    expect(fieldWorkPatchOf(extra({ lastReturn: resent, returned: { returnId: 'r2', returnedAtMs: 100 } })).resentAt).toBeNull();
    expect(fieldWorkPatchOf(extra({ lastReturn: { ...resent, endedKind: 'CANCELLED' } })).resentAt).toBeNull();
    expect(fieldWorkPatchOf(extra({ printed: { slipId: 9, slipNo: 101, printedAtMs: 200 } })).printedAt).toBe(200);
  });

  it('帯の姿: 印刷済（印刷時刻か伝票の状態）＞戻した＞再送信＞通常', () => {
    expect(fieldBandStateOf(fw(), 'INPUTTING')).toBe('normal');
    expect(fieldBandStateOf(fw({ resentAt: 1 }), 'INPUTTING')).toBe('resent');
    expect(fieldBandStateOf(fw({ resentAt: 1, returnedAt: 2 }), 'INPUTTING')).toBe('returned');
    expect(fieldBandStateOf(fw({ returnedAt: 2 }), 'PRINTED')).toBe('printed');
    expect(fieldBandStateOf(fw({ printedAt: 3 }), 'INPUTTING')).toBe('printed');
    for (const s of ['LEDGER_CONFIRMED', 'VOID'] as const) expect(fieldBandStateOf(fw(), s)).toBe('printed');
  });

  it('戻してある間だけ止める。外場で削除・印刷済み・外場でない普通のタブは止めない', () => {
    expect(isFieldReturned({ fieldWork: fw({ returnedAt: 2 }), slipStatus: 'INPUTTING' })).toBe(true);
    expect(isFieldReturned({ fieldWork: fw({ returnedAt: 2, discardedAt: 3 }), slipStatus: 'INPUTTING' })).toBe(false);
    expect(isFieldReturned({ fieldWork: fw({ returnedAt: 2 }), slipStatus: 'PRINTED' })).toBe(false);
    expect(isFieldReturned({ slipStatus: 'INPUTTING' })).toBe(false);
    expect(isFieldReturned(undefined)).toBe(false);
  });

  it('「↩ 外場へ戻す」は通常と再送信のときだけ押せる', () => {
    expect(canReturnToField({ fieldWork: fw(), slipStatus: 'INPUTTING' })).toBe(true);
    expect(canReturnToField({ fieldWork: fw({ resentAt: 1 }), slipStatus: 'INPUTTING' })).toBe(true);
    expect(canReturnToField({ fieldWork: fw({ returnedAt: 1 }), slipStatus: 'INPUTTING' })).toBe(false);
    expect(canReturnToField({ fieldWork: fw(), slipStatus: 'PRINTED' })).toBe(false);
    expect(canReturnToField({ fieldWork: fw({ discardedAt: 1 }), slipStatus: 'INPUTTING' })).toBe(false);
    expect(canReturnToField({ slipStatus: 'INPUTTING' })).toBe(false);
  });

  it('誤り札は axios の response.data（オブジェクトでも文字列でも）から取る。無ければ undefined', () => {
    expect(fieldLaunchErrorCode(err('NOT_SUBMITTED'))).toBe('NOT_SUBMITTED');
    expect(fieldLaunchErrorCode(err('ALREADY_FINAL', true))).toBe('ALREADY_FINAL');
    expect(fieldLaunchErrorCode(new Error('x'))).toBeUndefined();
    expect(fieldLaunchErrorCode({ response: { data: 'oops' } })).toBeUndefined();
  });

  it('印刷済みを伝えるのは: 印刷後・未伝達・諦めていない・外場で削除されていない・伝票 id がある', () => {
    const tab = { fieldWork: fw(), slipStatus: 'PRINTED' as const, savedSlipId: 9 };
    expect(needsFieldPrintMark(tab)).toBe(true);
    expect(needsFieldPrintMark({ ...tab, slipStatus: 'LEDGER_CONFIRMED' })).toBe(true);
    expect(needsFieldPrintMark({ ...tab, slipStatus: 'INPUTTING' })).toBe(false);
    expect(needsFieldPrintMark({ ...tab, slipStatus: 'VOID' })).toBe(false);
    expect(needsFieldPrintMark({ ...tab, savedSlipId: null })).toBe(false);
    expect(needsFieldPrintMark({ ...tab, fieldWork: fw({ printedAt: 1 }) })).toBe(false);
    expect(needsFieldPrintMark({ ...tab, fieldWork: fw({ printMarkGiveUp: true }) })).toBe(false);
    expect(needsFieldPrintMark({ ...tab, fieldWork: fw({ discardedAt: 1 }) })).toBe(false);
    expect(needsFieldPrintMark({ slipStatus: 'PRINTED', savedSlipId: 9 })).toBe(false);
  });

  it('印刷済みの伝達: 成功＝marked（後端の時刻・無ければ今）／ALREADY_FINAL・SLIP_NOT_FOUND＝final（もう試さない）／他＝retry', async () => {
    const ok = { markPrinted: async () => extra({ printed: { slipId: 9, slipNo: 1, printedAtMs: 777 } }) };
    expect(await markFieldWorkPrinted(ok, 'd', 'w1', 9)).toEqual({ kind: 'marked', printedAt: 777 });
    expect(await markFieldWorkPrinted({ markPrinted: async () => extra() }, 'd', 'w1', 9, () => 555)).toEqual({ kind: 'marked', printedAt: 555 });
    for (const code of ['ALREADY_FINAL', 'SLIP_NOT_FOUND']) {
      expect(await markFieldWorkPrinted({ markPrinted: async () => { throw err(code); } }, 'd', 'w1', 9)).toEqual({ kind: 'final' });
    }
    expect(await markFieldWorkPrinted({ markPrinted: async () => { throw new Error('net'); } }, 'd', 'w1', 9)).toEqual({ kind: 'retry' });
    expect(await markFieldWorkPrinted({ markPrinted: async () => { throw err('FIELD_KEY_REJECTED'); } }, 'd', 'w1', 9)).toEqual({ kind: 'retry' });
  });

  it('時刻は JST の HH:mm（null は空）', () => {
    expect(fieldClock(Date.UTC(2026, 9, 18, 1, 5))).toBe('10:05');
    expect(fieldClock(Date.UTC(2026, 9, 18, 15, 30))).toBe('00:30');
    expect(fieldClock(null)).toBe('');
    expect(fieldClock(undefined)).toBe('');
  });

  describe('戻してから外場が変えた欄（黄色「外場が変更」・草稿 v1 ⑤）', () => {
    const v = { productId: '7', productName: '鉄くず', gross: '100', deduction: '0', tare: '0', dustRate: '0' };
    const patch = (over: Partial<FieldReadingPatch> = {}): FieldReadingPatch => ({ readingId: 'r1', ...v, prev: v, ...over });

    it('🔴 変わった欄だけ印す・何度変わっても 1 つ・品名だけ埋まった（目録が後から届いた）のは印さない', () => {
      const once = mergeReturnMarks(undefined, [patch({ gross: '90' })], []);
      expect(once).toEqual({ 'field:r1': { cells: ['gross'] } });
      const twice = mergeReturnMarks(once, [patch({ gross: '80', prev: { ...v, gross: '90' }, deduction: '2' })], []);
      expect(twice).toEqual({ 'field:r1': { cells: ['gross', 'deduction'] } });
      expect(mergeReturnMarks(undefined, [patch({ prev: { ...v, productName: '' } })], [])).toBeUndefined();
      expect(mergeReturnMarks(undefined, [patch({ productId: '8', productName: '銅' })], [])).toEqual({ 'field:r1': { cells: ['product'] } });
    });

    it('🔴 足した行は「追加」のまま・消えた行は「削除」・消えた後に来たら全部の欄', () => {
      const added = mergeReturnMarks(undefined, [patch({ prev: undefined })], []);
      expect(added).toEqual({ 'field:r1': { row: 'added' } });
      expect(mergeReturnMarks(added, [patch({ gross: '1' })], [])).toEqual({ 'field:r1': { row: 'added' } });
      const removed = mergeReturnMarks(undefined, [], ['r2']);
      expect(removed).toEqual({ 'field:r2': { row: 'removed' } });
      expect(mergeReturnMarks(removed, [patch({ readingId: 'r2', prev: undefined })], [])!['field:r2'].cells).toHaveLength(5);
    });

    it('🔴 見た目: 戻した・再送信の間だけ。重量が変われば正味、品名が変われば単価も。札は行の最初の欄 1 つ', () => {
      const marks = { 'field:r1': { cells: ['gross' as const] }, 'field:r2': { cells: ['product' as const] }, 'field:r3': { row: 'removed' as const } };
      const tab = (over: Partial<FieldWorkRef>, slipStatus: 'INPUTTING' | 'PRINTED' = 'INPUTTING') => ({ fieldWork: fw({ returnMarks: marks, ...over }), slipStatus });
      const face = fieldReturnFaceOf(tab({ resentAt: 1 }), 'field:r1')!;
      expect([...face.cells]).toEqual(['gross', 'net']);
      expect(face.label).toBe('changed');
      expect(fieldReturnLabelCell(face)).toBe('gross');
      expect([...fieldReturnFaceOf(tab({ returnedAt: 1 }), 'field:r2')!.cells]).toEqual(['product', 'price']);
      expect(fieldReturnFaceOf(tab({ resentAt: 1 }), 'field:r3')!.label).toBe('removed');
      expect(fieldReturnFaceOf(tab({}), 'field:r1')).toBeNull();                       // 戻していない
      expect(fieldReturnFaceOf(tab({ resentAt: 1 }, 'PRINTED'), 'field:r1')).toBeNull(); // 印刷した
      expect(fieldReturnFaceOf(tab({ resentAt: 1, discardedAt: 1 }), 'field:r1')).toBeNull();
      expect(fieldReturnFaceOf(tab({ resentAt: 1 }), undefined)).toBeNull();          // PC で足した行
      expect(tracksReturnChanges(tab({ returnedAt: 1 }))).toBe(true);
      expect(tracksReturnChanges(tab({}))).toBe(false);
    });

    it('🔴 読み直しで戻しが閉じた・別の PC が新しく戻したら、前の戻しの印と数を捨てる。同じ戻しの間は残す', () => {
      const held = fw({ returnedAt: 5, changesSinceReturn: 2, returnMarks: { 'field:r1': { cells: ['gross'] } } });
      expect(fieldWorkSyncPatchOf(held, extra({ returned: { returnId: 'r', returnedAtMs: 5 } }))).not.toHaveProperty('returnMarks');
      expect(fieldWorkSyncPatchOf(held, extra({ returned: { returnId: 'r', returnedAtMs: 9 } }))).toMatchObject({ returnMarks: undefined, changesSinceReturn: 0 });
      expect(fieldWorkSyncPatchOf(held, extra({ lastReturn: { returnId: 'r', returnedAtMs: 5, endedKind: 'CANCELLED', endedAtMs: 6 } }))).toMatchObject({ returnMarks: undefined });
      expect(fieldWorkSyncPatchOf(held, extra({ lastReturn: { returnId: 'r', returnedAtMs: 5, endedKind: 'RESENT', endedAtMs: 6 } }))).not.toHaveProperty('returnMarks');
      // 見ていない間に戻し→再送信が終わった（前と違う再送信）: 前の印を捨てて数え直す。同じ再送信のままなら残す
      const resentSeen = fw({ resentAt: 6, changesSinceReturn: 2, returnMarks: { 'field:r1': { cells: ['gross'] } } });
      expect(fieldWorkSyncPatchOf(resentSeen, extra({ lastReturn: { returnId: 'r2', returnedAtMs: 7, endedKind: 'RESENT', endedAtMs: 8 } }))).toMatchObject({ returnMarks: undefined, changesSinceReturn: 0 });
      expect(fieldWorkSyncPatchOf(resentSeen, extra({ lastReturn: { returnId: 'r', returnedAtMs: 5, endedKind: 'RESENT', endedAtMs: 6 } }))).not.toHaveProperty('returnMarks');
    });
  });

  describe('戻し中に取り消しが届かない・強制印刷（D 草稿 v2・大王 10-19）', () => {
    const returned = (over: Partial<FieldWorkRef> = {}) => ({ fieldWork: fw({ returnedAt: 5, ...over }), slipStatus: 'SAVED' as const });

    it('🔴 取り消しが 1 回失敗した・または 15 秒続けてつながらないときだけ stuck。外場が終わっていたら ended', () => {
      expect(fieldReturnStuckOf(returned(), 0)).toBeNull();
      expect(fieldReturnStuckOf(returned(), FIELD_UNREACHABLE_MS - 1)).toBeNull();
      expect(fieldReturnStuckOf(returned(), FIELD_UNREACHABLE_MS)).toBe('unreachable');
      expect(fieldReturnStuckOf(returned({ cancelReturnFailed: { at: 9, ended: false } }), 0)).toBe('unreachable');
      expect(fieldReturnStuckOf(returned({ cancelReturnFailed: { at: 9, ended: true } }), 0)).toBe('ended');
    });

    it('🔴 戻した後に外場が直し始めた（補録）なら editing —— 取り消せない・橙のまま強制印刷が出口（大王 10-22「补录后不能取消」・裁定 92）', () => {
      expect(fieldWorkPatchOf(extra({ returned: { returnId: 'r', returnedAtMs: 5, fieldTouched: true } })).returnFieldTouched).toBe(true);
      expect(fieldWorkPatchOf(extra({ returned: { returnId: 'r', returnedAtMs: 5 } })).returnFieldTouched).toBe(false);   // 旧い後端は「分からない」＝触っていない扱い（今までどおり）
      expect(fieldReturnStuckOf(returned({ returnFieldTouched: true }), 0)).toBe('editing');
      expect(fieldReturnStuckOf(returned({ returnFieldTouched: true }), FIELD_UNREACHABLE_MS)).toBe('editing');
      expect(fieldReturnStuckOf(returned({ returnFieldTouched: true, cancelReturnFailed: { at: 9, ended: true } }), 0)).toBe('ended');   // 外場が終わっていたらそちらを言う
      expect(fieldBandFaceOf(returned({ returnFieldTouched: true }), 'editing')).toBe('returned');   // 赤くしない（外場は仕事をしている）
      expect(fieldReturnStuckOf({ fieldWork: fw({ returnFieldTouched: true }), slipStatus: 'SAVED' }, 0)).toBeNull();   // 戻していなければ何もない
    });

    it('戻していない・印刷済み・外場で削除のタブは stuck にならない（赤い釦を出さない）', () => {
      const failed = { cancelReturnFailed: { at: 9, ended: false } };
      expect(fieldReturnStuckOf({ fieldWork: fw(failed), slipStatus: 'SAVED' }, 99_999)).toBeNull();
      expect(fieldReturnStuckOf({ ...returned(failed), slipStatus: 'PRINTED' }, 99_999)).toBeNull();
      expect(fieldReturnStuckOf(returned({ ...failed, discardedAt: 1 }), 99_999)).toBeNull();
      expect(fieldReturnStuckOf(null, 99_999)).toBeNull();
    });

    it('🔴 帯の姿: stuck → 強制印刷して未通知（forcedPending）→ 外場へ伝わった／外場が終わっていた（forcedPrinted）', () => {
      expect(fieldBandFaceOf(returned(), null)).toBe('returned');
      expect(fieldBandFaceOf(returned(), 'unreachable')).toBe('stuck');
      const forced = { ...returned(forcedWhileReturnedPatch(100, '佐藤')), slipStatus: 'PRINTED' as const };
      expect(fieldBandFaceOf(forced, null)).toBe('forcedPending');
      expect(fieldBandFaceOf({ ...forced, fieldWork: { ...forced.fieldWork, printedAt: 200 } }, null)).toBe('forcedPrinted');
      expect(fieldBandFaceOf({ ...forced, fieldWork: { ...forced.fieldWork, printMarkGiveUp: true } }, null)).toBe('forcedPrinted');
      // 普通に刷った（戻していない）タブは今までどおり printed
      expect(fieldBandFaceOf({ fieldWork: fw(), slipStatus: 'PRINTED' }, null)).toBe('printed');
    });

    it('🔴 印刷済み（普通・戻し中に強制印刷して伝わった）は「外場へ戻す」を出さない（大王 10-22）', () => {
      expect(fieldBandOffersReturn('printed')).toBe(false);
      expect(fieldBandOffersReturn('forcedPrinted')).toBe(false);
      expect(fieldBandOffersReturn('normal')).toBe(true);
      expect(fieldBandOffersReturn('resent')).toBe(true);
    });

    it('外場の線が出る単だけ（捨てた外場の単・普通の単は出ない）', () => {
      expect(fieldTopLineShown({ fieldWork: fw() })).toBe(true);
      expect(fieldTopLineShown({ fieldWork: { ...fw(), discardedAt: 1 } })).toBe(true);   // 外場で消された単も同じ場所に赤い帯（D 草稿 v5 ③）
      expect(fieldTopLineShown({})).toBe(false);
    });

    it('🔴 刷ったのに印刷済みの記録が後端へ届かなかった（SAVED のまま）: 赤い釦は出さない・帯は「未記録」（T 実測 10-19 C）', () => {
      const p = forcedWhileReturnedPatch(100, '佐藤');
      const unsent = returned({ ...p, cancelReturnFailed: { at: 9, ended: false } });
      expect(fieldReturnStuckOf(unsent, 99_999)).toBeNull();
      expect(fieldReturnStuckOf(returned(p), 99_999)).toBeNull();
      expect(fieldBandFaceOf(unsent, 'unreachable')).toBe('forcedPending');
      expect(fieldForcedMarkUnsent(unsent)).toBe(true);
      // 届いた（PRINTED）・まだ刷っていない・戻していないなら「未記録」ではない
      expect(fieldForcedMarkUnsent({ ...returned(p), slipStatus: 'PRINTED' })).toBe(false);
      expect(fieldForcedMarkUnsent(returned())).toBe(false);
      expect(fieldForcedMarkUnsent({ fieldWork: fw(p), slipStatus: 'SAVED' })).toBe(false);
      expect(fieldForcedMarkUnsent(null)).toBe(false);
    });

    it('強制印刷の控えは時刻・操作員を持ち、取り消しの失敗は消す', () => {
      expect(forcedWhileReturnedPatch(100, '佐藤')).toEqual({ forcedWhileReturnedAt: 100, forcedWhileReturnedBy: '佐藤', cancelReturnFailed: null });
    });

    it('🔴 札 MARKED（後端が外場を閉じた）: 印刷済みの時刻を持ち、戻しと黄色を消す → 帯は「通知済み」', () => {
      const p = forcedWhileReturnedPatch(100, '佐藤', 'MARKED');
      expect(p).toEqual({ forcedWhileReturnedAt: 100, forcedWhileReturnedBy: '佐藤', cancelReturnFailed: null, printedAt: 100, returnedAt: null, returnMarks: undefined });
      expect('returnMarks' in p).toBe(true);
      expect(fieldBandFaceOf({ ...returned(p), slipStatus: 'PRINTED' }, null)).toBe('forcedPrinted');
    });

    it('🔴 札 FINAL（もう伝えられない）: 諦める印だけ（戻しは残す・取り直さない）', () => {
      const p = forcedWhileReturnedPatch(100, '佐藤', 'FINAL');
      expect(p).toEqual({ forcedWhileReturnedAt: 100, forcedWhileReturnedBy: '佐藤', cancelReturnFailed: null, printMarkGiveUp: true });
      expect(fieldBandFaceOf({ ...returned(p), slipStatus: 'PRINTED' }, null)).toBe('forcedPrinted');
    });

    it('札 FAILED・無し: 控えだけ（印刷済み・諦めは付けない＝取り直しが伝える・帯は「未通知」）', () => {
      for (const mark of ['FAILED', null, undefined] as const) {
        const p = forcedWhileReturnedPatch(100, '佐藤', mark);
        expect(p).toEqual({ forcedWhileReturnedAt: 100, forcedWhileReturnedBy: '佐藤', cancelReturnFailed: null });
        expect(fieldBandFaceOf({ ...returned(p), slipStatus: 'PRINTED' }, null)).toBe('forcedPending');
      }
    });

    it('🔴 戻しが閉じた・新しい戻しになったら「取り消しが届かなかった」を消す（同じ戻しの間は残す）', () => {
      const held = fw({ returnedAt: 5, cancelReturnFailed: { at: 9, ended: false } });
      expect(fieldWorkSyncPatchOf(held, extra({ returned: { returnId: 'r', returnedAtMs: 5 } }))).not.toHaveProperty('cancelReturnFailed');
      expect(fieldWorkSyncPatchOf(held, extra({ returned: { returnId: 'r2', returnedAtMs: 7 } }))).toMatchObject({ cancelReturnFailed: null });
      expect(fieldWorkSyncPatchOf(held, extra({ lastReturn: { returnId: 'r', returnedAtMs: 5, endedKind: 'CANCELLED', endedAtMs: 6 } }))).toMatchObject({ cancelReturnFailed: null });
      expect(fieldWorkSyncPatchOf(held, extra({ lastReturn: { returnId: 'r', returnedAtMs: 5, endedKind: 'RESENT', endedAtMs: 6 } }))).toMatchObject({ cancelReturnFailed: null });
    });
  });
});

describe('外場で消された来場（D 草稿 v5 ③・A #1067 変異）', () => {
  type TouchTab = Parameters<typeof pcTouchedFieldTab>[0];
  const fieldRow = (over: Partial<SlipFormItem> = {}) => ({ clientItemKey: `${FIELD_ROW_KEY_PREFIX}a`, productName: '込銅', grossWeight: '120', unitPrice: '', ...over }) as SlipFormItem;
  const tab = (over: Partial<TouchTab> = {}): TouchTab => ({
    customerId: null, customerName: '', remarks: '', savedSlipId: null, items: [fieldRow()], fieldWork: fw(), ...over,
  } as TouchTab);
  const asPlaced = () => true;

  it('🔴 PC が何もしていない（外場の行が置いたまま）なら触っていない —— 黙って閉じてよい', () => {
    expect(pcTouchedFieldTab(tab(), asPlaced)).toBe(false);
  });
  it('🔴 顧客を選んだだけ・名前を打っただけ・備考だけ・保存しただけでも「触った」（閉じずに赤い帯）', () => {
    expect(pcTouchedFieldTab(tab({ customerId: 12 }), asPlaced)).toBe(true);
    expect(pcTouchedFieldTab(tab({ customerName: '山田' }), asPlaced)).toBe(true);
    expect(pcTouchedFieldTab(tab({ remarks: '後で連絡' }), asPlaced)).toBe(true);
    expect(pcTouchedFieldTab(tab({ savedSlipId: 9 }), asPlaced)).toBe(true);
    expect(pcTouchedFieldTab(tab({ customerName: '   ', remarks: ' ' }), asPlaced)).toBe(false);
  });
  it('外場の値と違う手直し・PC で足した行も「触った」', () => {
    expect(pcTouchedFieldTab(tab(), () => false)).toBe(true);
    expect(pcTouchedFieldTab(tab({ fieldWork: fw({ overrides: [{ key: 'a:unitPrice', fence: 1 }] }) }), asPlaced)).toBe(true);
    expect(pcTouchedFieldTab(tab({ items: [fieldRow(), { clientItemKey: 'pc-1', productName: '', grossWeight: '', unitPrice: '31' } as SlipFormItem] }), asPlaced)).toBe(true);
  });
  it('🔴 消された札は刷れない。もう刷った（printedAt・印刷済み・作廃）なら止めない（再印刷はロック側）', () => {
    expect(isFieldDeleted({ fieldWork: fw({ discardedAt: 7000 }) })).toBe(true);
    expect(isFieldDeleted({ fieldWork: fw({ discardedAt: 7000 }), slipStatus: 'SAVED' })).toBe(true);
    expect(isFieldDeleted({ fieldWork: fw({ discardedAt: 7000, printedAt: 6000 }) })).toBe(false);
    expect(isFieldDeleted({ fieldWork: fw({ discardedAt: 7000 }), slipStatus: 'PRINTED' })).toBe(false);
    expect(isFieldDeleted({ fieldWork: fw() })).toBe(false);
    expect(isFieldDeleted({})).toBe(false);
  });
});

describe('印刷に乗せる外場の来場（裁定 116・大王 10-30「内场印完记完，外场还能改」）', () => {
  it('🔴 戻していない普通の印刷でも来場を付ける（位置は付けない）', () => {
    expect(fieldWorkToMarkOnPrint({ fieldWork: fw(), slipStatus: 'SAVED' })).toEqual({ workId: 'w1', seen: null });
    expect(fieldWorkToMarkOnPrint({ fieldWork: fw({ origin: 'PC' }), slipStatus: 'SAVED' })).toEqual({ workId: 'w1', seen: null });
  });
  it('戻し中の強制印刷は取り込んでいた位置も付ける', () => {
    const seen = { epoch: 2, seq: 17 };
    expect(fieldWorkToMarkOnPrint({ fieldWork: fw({ returnedAt: 1, forcedSeen: seen }), slipStatus: 'SAVED' })).toEqual({ workId: 'w1', seen });
  });
  it('外場が消した来場・来場の無いタブは付けない', () => {
    expect(fieldWorkToMarkOnPrint({ fieldWork: fw({ discardedAt: 1 }), slipStatus: 'SAVED' })).toBeNull();
    expect(fieldWorkToMarkOnPrint({ slipStatus: 'SAVED' })).toBeNull();
    expect(fieldWorkToMarkOnPrint(null)).toBeNull();
  });
});
