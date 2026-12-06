import { beforeEach, describe, expect, it } from 'vitest';
import { classifyLinkFailure, convertedLineParts, parseSlipNoInput, slipItemSummary } from './tempSlip';
import { forgetTempOpened, getTempOpenedAt, nowLocalIso, rememberTempOpened } from './tempSlipOpened';

/** このリポジトリの Vitest は node 環境。localStorage の最小実装を globalThis に置く（draftStorage.test.ts と同じ作法） */
const store = new Map<string, string>();
function installStorage(broken = false) {
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => { if (broken) throw new Error('blocked'); return store.has(k) ? store.get(k)! : null; },
    setItem: (k: string, v: string) => { if (broken) throw new Error('blocked'); store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  } as Storage;
}

describe('parseSlipNoInput（伝票番号の入力）', () => {
  it('数字だけを受け付ける。全角は半角へ、前後の空白は許す', () => {
    expect(parseSlipNoInput('100245')).toBe(100245);
    expect(parseSlipNoInput(' 100245 ')).toBe(100245);
    expect(parseSlipNoInput('１００２４５')).toBe(100245);
    expect(parseSlipNoInput('38851')).toBe(38851);
  });

  it('空・0・数字以外・小数・負・桁あふれは無効（null）', () => {
    for (const bad of ['', '   ', '0', '000', 'abc', '12a', 'JW-38851', '12.5', '-5', '1 2', '1234567890']) {
      expect(parseSlipNoInput(bad), JSON.stringify(bad)).toBeNull();
    }
    // 9 桁ちょうどは通る（後端の Integer に収まる上限の手前）
    expect(parseSlipNoInput('999999999')).toBe(999999999);
  });
});

describe('classifyLinkFailure（転記の失敗理由を種類へ）', () => {
  // 後端の文言そのまま（TempWeighSlipIntegrationTest.linkFailureMessagesAreTheContractTheFrontendMaps が固定している語）
  const cases: Array<[number, string, ReturnType<typeof classifyLinkFailure>]> = [
    [404, '正式伝票が見つかりません: 987654321', 'slipNotFound'],
    [404, '一時計量票が見つかりません: 12', 'tempNotFound'],
    [409, '作廃済みの伝票へは関連づけられません', 'slipVoid'],
    [409, '仕入／販売の種別が一時計量票と違う伝票です', 'typeMismatch'],
    [409, 'この一時計量票より前に作られた伝票へは関連づけられません', 'slipEarlier'],
    [409, 'この伝票は別の一時計量票に関連づけ済みです', 'slipClaimed'],
    [409, 'この一時計量票は別の伝票へ転記済みです', 'alreadyConverted'],
    [409, '作廃済みの一時計量票は転記できません', 'tempVoid'],
  ];
  it.each(cases)('%s %s → %s', (status, message, kind) => {
    expect(classifyLinkFailure(status, message)).toBe(kind);
  });

  it('応答が無い（通信失敗）は unreachable。知らない 409・500 は unknown', () => {
    expect(classifyLinkFailure(undefined, undefined)).toBe('unreachable');
    expect(classifyLinkFailure(409, '知らない理由')).toBe('unknown');
    expect(classifyLinkFailure(500, '正式伝票が見つかりません')).toBe('unknown');
    expect(classifyLinkFailure(404, undefined)).toBe('slipNotFound');
  });
});

describe('convertedLineParts（転記済みの行に出す伝票番号）', () => {
  it('転記済みで番号があるときだけ返す。手動は来歴と時刻つき・自動は番号だけ', () => {
    expect(convertedLineParts({ status: 'CONVERTED', convertedSlipNo: 100245, convertSource: 'MANUAL', convertedAt: '2026-10-06T09:12:00' }))
      .toEqual({ slipNo: 100245, manual: true, at: '10/06 09:12' });
    expect(convertedLineParts({ status: 'CONVERTED', convertedSlipNo: 100231, convertSource: 'AUTO_LINK', convertedAt: '2026-10-04T16:50:00' }))
      .toEqual({ slipNo: 100231, manual: false, at: '10/04 16:50' });
  });

  it('未転記・作廃・番号が引けない行は null（何も出さない）', () => {
    expect(convertedLineParts({ status: 'ISSUED' })).toBeNull();
    expect(convertedLineParts({ status: 'VOID', convertedSlipNo: 5 })).toBeNull();
    expect(convertedLineParts({ status: 'CONVERTED' })).toBeNull();
  });
});

describe('tempSlipOpened（この PC が開いた覚え）', () => {
  beforeEach(() => { store.clear(); installStorage(); });

  it('覚える・読む・転記済みになった記録の分だけ消す', () => {
    expect(getTempOpenedAt(7)).toBeNull();
    rememberTempOpened(7, '2026-10-05T14:40:00');
    rememberTempOpened(8, '2026-10-05T15:00:00');
    expect(getTempOpenedAt(7)).toBe('2026-10-05T14:40:00');
    forgetTempOpened([7, 99]);
    expect(getTempOpenedAt(7)).toBeNull();
    expect(getTempOpenedAt(8)).toBe('2026-10-05T15:00:00');
  });

  it('壊れた保存値・使えない localStorage でも業務を止めない（覚えが無いだけ）', () => {
    store.set('tempSlip.openedFrom.v1', '{壊れた');
    expect(getTempOpenedAt(1)).toBeNull();
    store.set('tempSlip.openedFrom.v1', '[1,2]');
    expect(getTempOpenedAt(1)).toBeNull();
    installStorage(true);
    expect(() => rememberTempOpened(1, 'x')).not.toThrow();
    expect(getTempOpenedAt(1)).toBeNull();
    expect(() => forgetTempOpened([1])).not.toThrow();
  });

  it('nowLocalIso は秒までのローカル時刻', () => {
    expect(nowLocalIso(new Date(2026, 9, 6, 9, 12, 3))).toBe('2026-10-06T09:12:03');
  });
});

describe('slipItemSummary: 正式伝票の要約の単位は紙と同じ規則（#691 P2）', () => {
  it('単位の記録が無いタイヤの行は「本」', () => {
    expect(slipItemSummary([{ productName: 'タイヤ', netWeight: 4, unit: null }])).toBe('タイヤ 4本');
    expect(slipItemSummary([{ productName: 'タイヤ', netWeight: 4, unit: ' ' }])).toBe('タイヤ 4本');
  });
  it('記録された単位はそのまま・それ以外の空は kg', () => {
    expect(slipItemSummary([{ productName: 'タイヤ', netWeight: 160, unit: 'kg' }, { productName: '鉄', netWeight: 1, unit: 'kg' }]))
      .toBe('タイヤ 160kg 他1件');
    expect(slipItemSummary([{ productName: '鉄', netWeight: 120.5 }])).toBe('鉄 120.5kg');
  });
});
