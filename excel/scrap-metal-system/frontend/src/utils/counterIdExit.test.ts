import { describe, expect, it } from 'vitest';
import {
  COUNTER_ID_EXIT_CHOICES,
  counterIdExitEnabled,
  isDeclarationRoute,
  resolveCounterIdFace,
  shouldAdoptServerReading,
  shouldEnterDeclareFace,
} from './counterIdExit';

describe('身分証が出せないときの道（操作員が選ぶ）', () => {
  it('並びは裁定 8 のまま — 再読 → 操作員が読む → 客が打つ → 操作員が打つ', () => {
    // 🔴 この 4 つと<b>この順</b>が裁定そのもの。並べ替えたい衝動が来たら、
    //    まず大王に聞くこと（手間が軽い順に並んでいて、上 2 つは身分証を諦めていない）。
    expect(COUNTER_ID_EXIT_CHOICES.map((c) => c.testId)).toEqual([
      'counter-idexit-retry',
      'counter-idexit-scanner',
      'counter-idexit-customer',
      'counter-idexit-operator',
    ]);
  });

  it('先頭は何の状態も変えない（＝窓を閉じるだけ）', () => {
    expect(COUNTER_ID_EXIT_CHOICES[0].kind).toBe('CLOSE');
    expect(COUNTER_ID_EXIT_CHOICES[0].route).toBeUndefined();
  });

  it('道を決める釦は 2 つだけで、どちらも申告の道へ入る', () => {
    const routes = COUNTER_ID_EXIT_CHOICES.filter((c) => c.kind === 'ROUTE').map((c) => c.route);
    expect(routes).toEqual(['CUSTOMER_INPUT', 'OPERATOR_INPUT']);
  });

  it('読み取り機が居ない日は、消さずに灰色 + 理由', () => {
    const scanner = COUNTER_ID_EXIT_CHOICES.find((c) => c.kind === 'SCANNER')!;
    expect(counterIdExitEnabled(scanner, { scannerOnline: false }))
      .toEqual({ enabled: false, reasonKey: 'counterIdExit.scannerOffline' });
    expect(counterIdExitEnabled(scanner, { scannerOnline: true })).toEqual({ enabled: true });
  });

  it('他の 3 つは読み取り機の有無に左右されない', () => {
    for (const c of COUNTER_ID_EXIT_CHOICES.filter((x) => x.kind !== 'SCANNER')) {
      expect(counterIdExitEnabled(c, { scannerOnline: false })).toEqual({ enabled: true });
    }
  });
});

describe('iPad がどの顔を出すか', () => {
  it('何も決めていなければ読み取り画面のまま（客に出口を見せない）', () => {
    expect(resolveCounterIdFace({ hasIdDoc: false, route: null })).toBe('SCAN');
    expect(resolveCounterIdFace({ hasIdDoc: false })).toBe('SCAN');
  });

  it('客が打つ道 → 申告の頁、操作員が打つ道 → 待ち顔', () => {
    expect(resolveCounterIdFace({ hasIdDoc: false, route: 'CUSTOMER_INPUT' })).toBe('DECLARE');
    expect(resolveCounterIdFace({ hasIdDoc: false, route: 'OPERATOR_INPUT' })).toBe('WAIT');
  });

  it('🔴 読めた事実が道より強い — 待っている間に読めた便は読み取りの流れへ戻る', () => {
    // 申告は身分証が無い人のための第2の道であって、読めた便を上書きする物ではない。
    // ここが逆になると、通ったのに申告の頁が出て職業まで聞くことになる。
    expect(resolveCounterIdFace({ hasIdDoc: true, route: 'CUSTOMER_INPUT' })).toBe('SCAN');
    expect(resolveCounterIdFace({ hasIdDoc: true, route: 'OPERATOR_INPUT' })).toBe('SCAN');
  });
});

describe('4 号（申告および署名）の道か', () => {
  it('身分証が読めていない + 道が決まっている ときだけ true', () => {
    expect(isDeclarationRoute({ hasIdDoc: false, route: 'CUSTOMER_INPUT' })).toBe(true);
    expect(isDeclarationRoute({ hasIdDoc: false, route: 'OPERATOR_INPUT' })).toBe(true);
  });

  it('読めた便・まだ道が決まっていない便は false', () => {
    expect(isDeclarationRoute({ hasIdDoc: true, route: 'CUSTOMER_INPUT' })).toBe(false);
    expect(isDeclarationRoute({ hasIdDoc: false, route: null })).toBe(false);
  });
});

describe('忘れた iPad が読み取り結果を思い出す（2026-09-19 の本番事故）', () => {
  it('🔴 端末が忘れていて、後端が中身つきで持っていれば拾う', () => {
    expect(shouldAdoptServerReading({
      reading: { status: 'DONE', name: '試験 太郎', address: '東京都…' },
      hasLocalReading: false,
    })).toBe(true);
  });

  it('手元に在る値は上書きしない（台の上で読んだばかりのほうが新しい）', () => {
    expect(shouldAdoptServerReading({
      reading: { status: 'DONE', name: '試験 太郎' },
      hasLocalReading: true,
    })).toBe(false);
  });

  it('🔴 DONE でも中身が空なら拾わない — 空欄の確認画面を客の前に出さない', () => {
    expect(shouldAdoptServerReading({
      reading: { status: 'DONE', name: '  ', address: null },
      hasLocalReading: false,
    })).toBe(false);
  });

  it('まだ読めていない・そもそも無い便は拾わない', () => {
    expect(shouldAdoptServerReading({ reading: { status: 'PENDING', name: '試験' }, hasLocalReading: false })).toBe(false);
    expect(shouldAdoptServerReading({ reading: { status: 'NONE' }, hasLocalReading: false })).toBe(false);
    expect(shouldAdoptServerReading({ hasLocalReading: false })).toBe(false);
  });
});

/**
 * 🔴 大王 2026-09-19 本番実測「这个明细我也传不过去」の真因を釘で止める。
 *
 * <p>PC が明細を送るたびに効果が走り直し、3/4 まで進んだ客が 2/4 へ引き戻されていた。
 * 「いま DECLARE か」で書くと再実行のたびに真になる ——
 * 「DECLARE へ<b>変わったか</b>」でなければならない。</p>
 */
describe('申告の頁へ移すのは、道がそこへ変わったその一度だけ', () => {
  it('道が申告へ変わったら移す', () => {
    expect(shouldEnterDeclareFace('DECLARE', null)).toBe(true);
    expect(shouldEnterDeclareFace('DECLARE', 'SCAN')).toBe(true);
    expect(shouldEnterDeclareFace('DECLARE', 'WAIT')).toBe(true);
  });

  it('🔴 同じ道のまま効果が走り直しても<b>動かさない</b>（明細を送るたびに戻された穴）', () => {
    expect(shouldEnterDeclareFace('DECLARE', 'DECLARE')).toBe(false);
  });

  it('申告以外の道では移さない', () => {
    expect(shouldEnterDeclareFace('SCAN', 'DECLARE')).toBe(false);
    expect(shouldEnterDeclareFace('WAIT', 'DECLARE')).toBe(false);
    expect(shouldEnterDeclareFace('SCAN', null)).toBe(false);
  });

  it('一度きりにはしない —— 読み取りへ戻して再び申告にした便でも効く', () => {
    // 操作員が 申告 → 読み取り → 申告 と替えた流れ
    expect(shouldEnterDeclareFace('DECLARE', 'SCAN')).toBe(true);
  });
});

describe('B2: 銅なし 1 万円未満（NAME_SIGN）は証明書を読まず氏名の頁へ', () => {
  it('道が無く NAME_SIGN なら確認（氏名）の頁', () => {
    expect(resolveCounterIdFace({ hasIdDoc: false, nameSign: true })).toBe('DECLARE');
  });
  it('読めた証明書・操作員の決めた道が優先。NAME_SIGN でなければ読み取りのまま', () => {
    expect(resolveCounterIdFace({ hasIdDoc: true, nameSign: true })).toBe('SCAN');
    expect(resolveCounterIdFace({ hasIdDoc: false, route: 'OPERATOR_INPUT', nameSign: true })).toBe('WAIT');
    expect(resolveCounterIdFace({ hasIdDoc: false, nameSign: false })).toBe('SCAN');
  });
  it('第④種（申告）とは名乗らない —— 職業・年齢を求めない', () => {
    expect(isDeclarationRoute({ hasIdDoc: false, route: null })).toBe(false);
  });
});
