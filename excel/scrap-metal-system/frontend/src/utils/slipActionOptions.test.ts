import { describe, it, expect } from 'vitest';
import {
  visibleActionOptions,
  isSaleSlipType,
  defaultActionFlags,
  reconcileActionFlags,
  countEnabledActions,
  resolveSlipActionPresentation,
  visibleLockedActions,
  isReprintStatus,
  canPrintSlip,
  canEditSlipPhotos,
} from './slipActionOptions';
import type { SlipActionFlags } from '../stores/useSlipActionStore';
import { PAYMENT_CONFIRM_ACTION_LABEL, SALE_RECORD_ACTION_LABEL } from './slipStatusLabels';

const ALL_ON: SlipActionFlags = {
  doPrint: true,
  doEmail: true,
  doLine: true,
  doSlack: true,
  doLedger: true,
  doSaleRecord: true,
};

describe('visibleActionOptions — 設定で OFF のチャネルは行ごと消す', () => {
  it('全部有効なら 5 行、並びは 印刷 → メール → LINE → Slack → 記帳', () => {
    const keys = visibleActionOptions({
      emailEnabled: true,
      lineEnabled: true,
      slackEnabled: true,
    }).map((o) => o.key);
    expect(keys).toEqual(['doPrint', 'doEmail', 'doLine', 'doSlack', 'doLedger']);
  });

  // 大王の実際の要望そのもの
  it('LINE を設定で切ると LINE の行が消える（グレーで残さない）', () => {
    const keys = visibleActionOptions({
      emailEnabled: true,
      lineEnabled: false,
      slackEnabled: true,
    }).map((o) => o.key);
    expect(keys).toEqual(['doPrint', 'doEmail', 'doSlack', 'doLedger']);
    expect(keys).not.toContain('doLine');
  });

  it('通知チャネルが全部 OFF でも 印刷・記帳 は残る（通知ではないので）', () => {
    const keys = visibleActionOptions({
      emailEnabled: false,
      lineEnabled: false,
      slackEnabled: false,
    }).map((o) => o.key);
    expect(keys).toEqual(['doPrint', 'doLedger']);
  });

  // 読み込み中に行が消えてまた生えるとチラつく。
  // 「設定を読めなかった」を「無効」と同じ扱いにすると、通信が不安定な日に黙って通知が止まる
  it('設定が未取得のときは減らさない（分からないときは全部出す）', () => {
    expect(visibleActionOptions(undefined).map((o) => o.key)).toHaveLength(5);
    expect(visibleActionOptions(null).map((o) => o.key)).toHaveLength(5);
  });

  it('鍵が欠けている応答（古い後端）でも減らさない', () => {
    // Slack を返さない後端（V34 直後の /notifications/status がこれだった）
    const keys = visibleActionOptions({ emailEnabled: true, lineEnabled: true }).map((o) => o.key);
    expect(keys).toContain('doSlack');
  });

  it('記帳は必ず最後（金の行き先なので、目が最後に落ちる位置に置く）', () => {
    const keys = visibleActionOptions({ emailEnabled: false, lineEnabled: false, slackEnabled: false });
    expect(keys[keys.length - 1].key).toBe('doLedger');
  });

  it('ラベルは日本語のまま（画面の見た目を変えない）', () => {
    const labels = visibleActionOptions({ emailEnabled: true, lineEnabled: true, slackEnabled: true })
      .map((o) => o.label);
    // ⚠️ 記帳の行だけは<b>字面を書かない</b> — 呼び名の正本は slipStatusLabels 側で、
    //    そこが唯一の変更点であるべきだから。ここに字面を書くと、改名のたびに
    //    2 箇所直すことになり、片方だけ古いまま残る（この改名で実際に落ちた）。
    expect(labels).toEqual(['印刷', 'メール', 'LINE', 'Slack', PAYMENT_CONFIRM_ACTION_LABEL]);
  });
});

describe('defaultActionFlags — 既定は設定由来（べた書きの全 true をやめる）', () => {
  it('使っていないチャネルは既定で OFF', () => {
    expect(defaultActionFlags({ emailEnabled: true, lineEnabled: false, slackEnabled: false })).toEqual({
      doPrint: true,
      doEmail: false,
      doLine: false,
      doSlack: false,
      doLedger: true,
      doSaleRecord: true,
    });
  });

  // ここに「既定で記帳しない」の口を開けると、出納帳に載らない伝票が静かに増える
  it('印刷と記帳は常に ON（通知設定に左右されない）', () => {
    const f = defaultActionFlags({ emailEnabled: false, lineEnabled: false, slackEnabled: false });
    expect(f.doPrint).toBe(true);
    expect(f.doLedger).toBe(true);
  });

  it('設定が未取得なら通知は全部 ON（ただし伝票ごとのメールは既定で OFF・10-18）', () => {
    expect(defaultActionFlags(undefined)).toEqual({ ...ALL_ON, doEmail: false });
  });
});

describe('reconcileActionFlags — 端末に残った古いチェックを均す', () => {
  // 今の実装は全部 true を localStorage に永続化している。設定で切った後も
  // その端末だけ送信要求を出し続ける
  it('消えたチャネルのフラグは強制的に false', () => {
    const out = reconcileActionFlags(ALL_ON, {
      emailEnabled: true,
      lineEnabled: false,
      slackEnabled: false,
    });
    expect(out.doLine).toBe(false);
    expect(out.doSlack).toBe(false);
  });

  it('出ている行で人が選んだ値は残す（勝手に戻さない）', () => {
    const saved: SlipActionFlags = { ...ALL_ON, doPrint: false, doEmail: false };
    const out = reconcileActionFlags(saved, {
      emailEnabled: true,
      lineEnabled: true,
      slackEnabled: true,
    });
    expect(out.doPrint).toBe(false);
    expect(out.doEmail).toBe(false);
  });

  it('設定が未取得でもチャネルは何も変えない（分からないときは減らさない）', () => {
    const saved: SlipActionFlags = { ...ALL_ON, doLine: false };
    // ⚠️ 記入の行だけは別。伝票区分は<b>必ず分かっている</b>ので、
    //    「分からないときは減らさない」の対象外 — 買いなら売鉄記録の行は
    //    そもそも画面に無いのだから、要求も飛ばしてはいけない。
    const out = reconcileActionFlags(saved, undefined, 'PURCHASE');
    expect(out).toEqual({ ...saved, doSaleRecord: false });
    expect(out.doLine).toBe(false);
    expect(out.doEmail).toBe(true);
  });

  it('入力を書き換えない（呼び出し側の state を壊さない）', () => {
    const saved = { ...ALL_ON };
    reconcileActionFlags(saved, { emailEnabled: false, lineEnabled: false, slackEnabled: false });
    expect(saved).toEqual(ALL_ON);
  });
});

describe('countEnabledActions — 「実行」の脇に出す要約', () => {
  it('出ている行だけを数える（消えた行の ON は数に入れない）', () => {
    expect(
      countEnabledActions(ALL_ON, { emailEnabled: true, lineEnabled: false, slackEnabled: false })
    ).toEqual({ on: 3, total: 3 });
  });

  it('全部切ってあれば 0/N（実行しても保存だけ、と分かる）', () => {
    const off: SlipActionFlags = {
      doPrint: false,
      doEmail: false,
      doLine: false,
      doSlack: false,
      doLedger: false,
      doSaleRecord: false,
    };
    expect(countEnabledActions(off, { emailEnabled: true, lineEnabled: true, slackEnabled: true })).toEqual({
      on: 0,
      total: 5,
    });
  });
});

describe('resolveSlipActionPresentation — 実行内容から主ボタンと全操作の表示を作る', () => {
  const allOff: SlipActionFlags = {
    doPrint: false,
    doEmail: false,
    doLine: false,
    doSlack: false,
    doLedger: false,
    doSaleRecord: false,
  };

  it('仕入の主ボタンは印刷・出納帳記入、常駐要約には通知も全て残す', () => {
    const options = visibleActionOptions(undefined, 'PURCHASE');
    const flags = reconcileActionFlags(ALL_ON, undefined, 'PURCHASE');
    expect(resolveSlipActionPresentation(options, flags)).toEqual({
      primaryLabelKeys: ['slip.action.print', 'slip.action.paymentConfirm'],
      actionLabelKeys: [
        'slip.action.print', 'slip.action.emailLabel', 'slip.action.lineLabel',
        'slip.action.slackLabel', 'slip.action.paymentConfirm',
      ],
    });
  });

  it('販売は売鉄記録を示し、保存フラグに出納帳の ON が残っていても表示しない', () => {
    const options = visibleActionOptions(undefined, 'SALE');
    expect(resolveSlipActionPresentation(options, ALL_ON)).toEqual({
      primaryLabelKeys: ['slip.action.print', 'slip.action.saleRecord'],
      actionLabelKeys: [
        'slip.action.print', 'slip.action.emailLabel', 'slip.action.lineLabel',
        'slip.action.slackLabel', 'slip.action.saleRecord',
      ],
    });
  });

  it.each([
    ['PURCHASE', 'doPrint', 'slip.action.print'],
    ['PURCHASE', 'doLedger', 'slip.action.paymentConfirm'],
    ['SALE', 'doSaleRecord', 'slip.action.saleRecord'],
  ] as const)('単独操作 %s / %s に別の処理を加えない', (slipType, flag, label) => {
    expect(resolveSlipActionPresentation(
      visibleActionOptions(undefined, slipType),
      { ...allOff, [flag]: true }
    )).toEqual({ primaryLabelKeys: [label], actionLabelKeys: [label] });
  });

  it('通知だけなら主ボタンにも選んだ通知を出し、印刷・記入を名乗らない', () => {
    expect(resolveSlipActionPresentation(
      visibleActionOptions(undefined, 'PURCHASE'),
      { ...allOff, doEmail: true, doSlack: true }
    )).toEqual({
      primaryLabelKeys: ['slip.action.emailLabel', 'slip.action.slackLabel'],
      actionLabelKeys: ['slip.action.emailLabel', 'slip.action.slackLabel'],
    });
  });

  it('設定で無効な通知は主ボタンにも全操作の要約にも現れない', () => {
    const status = { emailEnabled: true, lineEnabled: false, slackEnabled: false };
    const flags = reconcileActionFlags(ALL_ON, status, 'PURCHASE');
    expect(resolveSlipActionPresentation(visibleActionOptions(status, 'PURCHASE'), flags)).toEqual({
      primaryLabelKeys: ['slip.action.print', 'slip.action.paymentConfirm'],
      actionLabelKeys: ['slip.action.print', 'slip.action.emailLabel', 'slip.action.paymentConfirm'],
    });
  });

  it('全て OFF なら両方に保存のみと出す', () => {
    expect(resolveSlipActionPresentation(visibleActionOptions(), allOff)).toEqual({
      primaryLabelKeys: ['slip.exec.saveOnly'],
      actionLabelKeys: ['slip.exec.saveOnly'],
    });
  });

  it('不可視の通知だけに古い ON が残っていても保存のみと出す', () => {
    const options = visibleActionOptions({ emailEnabled: false, lineEnabled: false, slackEnabled: false });
    expect(resolveSlipActionPresentation(options, {
      ...allOff, doEmail: true, doLine: true, doSlack: true,
    })).toEqual({
      primaryLabelKeys: ['slip.exec.saveOnly'],
      actionLabelKeys: ['slip.exec.saveOnly'],
    });
  });

  it('実行に渡すフラグとメニュー項目を書き換えない', () => {
    const options = Object.freeze(visibleActionOptions().map(option => Object.freeze(option)));
    const flags = Object.freeze({ ...ALL_ON });
    const before = JSON.stringify({ options, flags });
    resolveSlipActionPresentation(options, flags);
    expect(JSON.stringify({ options, flags })).toBe(before);
  });
});

describe('visibleLockedActions — 作廃からは通知も印刷も出さない', () => {
  // ⚠️ 本命。作廃伝票から飛ぶ通知の件名は「伝票 No.XXX が作成されました」で、
  //    受け手に取消と分かる手掛かりが無く、取消通知も出ないので打ち消せない
  it('作廃では1つも出さない（印刷も含めて）', () => {
    expect(visibleLockedActions('void', { emailEnabled: true, lineEnabled: true, slackEnabled: true })).toEqual([]);
  });

  it('印刷済・記帳済では出す（完了伝票の再送・再印刷は正当な操作）', () => {
    const ch = { emailEnabled: true, lineEnabled: true, slackEnabled: true };
    expect(visibleLockedActions('printed', ch)).toEqual(['print', 'email', 'line', 'slack']);
    expect(visibleLockedActions('confirmed', ch)).toEqual(['print', 'email', 'line', 'slack']);
  });

  // 「新規では LINE が無いのに、完了伝票には LINE がある」を作らない
  it('設定で切ったチャネルはここでも消える（開単画面と同じ判断）', () => {
    expect(visibleLockedActions('printed', { emailEnabled: true, lineEnabled: false, slackEnabled: false }))
      .toEqual(['print', 'email']);
  });

  it('通知が全部 OFF でも印刷は残る（通知チャネルではない）', () => {
    expect(visibleLockedActions('confirmed', { emailEnabled: false, lineEnabled: false, slackEnabled: false }))
      .toEqual(['print']);
  });

  it('設定が未取得なら減らさない（開単画面と同じ方針）', () => {
    expect(visibleLockedActions('printed', undefined)).toEqual(['print', 'email', 'line', 'slack']);
  });

  it('作廃は設定に関わらず空（チャネル判定より先に切る）', () => {
    expect(visibleLockedActions('void', undefined)).toEqual([]);
    expect(visibleLockedActions('void', { emailEnabled: false })).toEqual([]);
  });
});

describe('isReprintStatus — 作廃を「初回印刷」に落とさない', () => {
  // 初回扱いだと後端が新しい印刷スナップショットを insert し、
  // 印刷履歴の上で「その日に初めて刷られた有効伝票」になる
  it('作廃は再印刷側（初回ではない）', () => {
    expect(isReprintStatus('VOID')).toBe(true);
  });

  it('印刷済・記帳済は今までどおり再印刷', () => {
    expect(isReprintStatus('PRINTED')).toBe(true);
    expect(isReprintStatus('LEDGER_CONFIRMED')).toBe(true);
  });

  it('保存済み・未保存は初回', () => {
    expect(isReprintStatus('SAVED')).toBe(false);
    expect(isReprintStatus(null)).toBe(false);
    expect(isReprintStatus(undefined)).toBe(false);
  });
});

/**
 * 2026-08-09 の事故の再発防止。後端 `assertPrintable` を先に本番へ出したら、
 * 取引履歴（一覧・モバイル・詳細）と現金管理（出納帳詳細）の印刷/PDF ボタン計5つが
 * 作廃伝票で 409 になり、しかも blob なので理由が画面に出なかった。
 * 判定をここ1箇所に置き、5箇所すべてがこれを通す。
 */
describe('canPrintSlip — 紙を出してよいか（後端 assertPrintable の鏡）', () => {
  it('作廃は不可', () => {
    expect(canPrintSlip('VOID')).toBe(false);
  });

  it('入力中・印刷済・記帳済は従来どおり可（過剰ブロックの回帰止め）', () => {
    expect(canPrintSlip('SAVED')).toBe(true);
    expect(canPrintSlip('PRINTED')).toBe(true);
    expect(canPrintSlip('LEDGER_CONFIRMED')).toBe(true);
  });

  it('状態が未取得なら可（読み込み中にボタンが消えてまた生えるのを避ける）', () => {
    // 押しても後端が最終層として 409 で止めるので、ここで塞ぐ必要はない
    expect(canPrintSlip(undefined)).toBe(true);
    expect(canPrintSlip(null)).toBe(true);
  });
});


/* ========================================================================
 *  販売伝票では記帳の行を出さない（2026-08-18）
 *
 *  大王の実機報告: 販売で「記帳」を押すと 7 秒の自動記帳が走り切ってから
 *  「販売伝票は出納帳に記録できません」で赤字失敗する。
 *  後端（CashManagementService / confirmLedgerEntry）は元から拒否しており、
 *  前端だけが押せる場所に置き続けていた。
 * ===================================================================== */

const ALL_CHANNELS = { emailEnabled: true, lineEnabled: true, slackEnabled: true };

describe('isSaleSlipType', () => {
  it('SALE だけが真', () => {
    expect(isSaleSlipType('SALE')).toBe(true);
    expect(isSaleSlipType('PURCHASE')).toBe(false);
  });

  it('未指定・null は仕入扱い（＝偽）', () => {
    expect(isSaleSlipType()).toBe(false);
    expect(isSaleSlipType(null)).toBe(false);
    expect(isSaleSlipType(undefined)).toBe(false);
  });
});

describe('visibleActionOptions — 販売では記帳の行が消える', () => {
  it('SALE では出納帳ではなく売鉄記録の行になる', () => {
    const keys = visibleActionOptions(ALL_CHANNELS, 'SALE').map((o) => o.key);
    expect(keys).not.toContain('doLedger');
    expect(keys).toEqual(['doPrint', 'doEmail', 'doLine', 'doSlack', 'doSaleRecord']);
  });

  it('PURCHASE では従来どおり出納帳の行が出る', () => {
    const keys = visibleActionOptions(ALL_CHANNELS, 'PURCHASE').map((o) => o.key);
    expect(keys).toContain('doLedger');
    expect(keys).not.toContain('doSaleRecord');
  });

  it('記入の行は買いと売りで<b>同時に出ない</b>（後端は相手側を弾く）', () => {
    for (const t of ['SALE', 'PURCHASE', undefined, null]) {
      const keys = visibleActionOptions(ALL_CHANNELS, t).map((o) => o.key);
      const both = keys.filter((k) => k === 'doLedger' || k === 'doSaleRecord');
      expect(both, `slipType=${t} で記入の行が ${both.length} 本`).toHaveLength(1);
    }
  });

  it('記入の行のラベルは記入先を名乗る（買い=出納帳 / 売り=売鉄記録）', () => {
    // ⚠️ Array.prototype.at は tsconfig の lib 目標より新しい —— vitest は vite 経由なので
    //    通るが tsc が落ちる（＝手元で緑でも Vercel のビルドで死ぬ形）。使わない。
    const saleRows = visibleActionOptions(ALL_CHANNELS, 'SALE');
    const purchaseRows = visibleActionOptions(ALL_CHANNELS, 'PURCHASE');
    const saleLabel = saleRows[saleRows.length - 1].label;
    const purchaseLabel = purchaseRows[purchaseRows.length - 1].label;
    expect(saleLabel).toBe(SALE_RECORD_ACTION_LABEL);
    expect(purchaseLabel).toBe(PAYMENT_CONFIRM_ACTION_LABEL);
  });

  it('slipType 未指定・null は仕入扱い（記帳あり）', () => {
    // ⚠️ チャネル側の「分からないときは減らさない」とは別の話。
    //    伝票区分は必ず tab が持っているので、既定は仕入で構わない。
    for (const t of [undefined, null]) {
      expect(visibleActionOptions(ALL_CHANNELS, t).map((o) => o.key)).toContain('doLedger');
    }
    expect(visibleActionOptions(ALL_CHANNELS).map((o) => o.key)).toContain('doLedger');
  });

  it('印刷は販売でも必ず先頭に残る', () => {
    expect(visibleActionOptions(ALL_CHANNELS, 'SALE').map((o) => o.key)[0]).toBe('doPrint');
  });

  it('チャネル設定と併用しても壊れない（メール・LINE を切った販売）', () => {
    const keys = visibleActionOptions(
      { emailEnabled: false, lineEnabled: false, slackEnabled: true },
      'SALE'
    ).map((o) => o.key);
    expect(keys).toEqual(['doPrint', 'doSlack', 'doSaleRecord']);
  });
});

describe('reconcileActionFlags — 販売では端末に残った doLedger を落とす', () => {
  it('SALE では doLedger:true が false へ均される（画面に無い行の要求を飛ばさない）', () => {
    const out = reconcileActionFlags(ALL_ON, ALL_CHANNELS, 'SALE');
    expect(out.doLedger).toBe(false);
    expect(out.doSaleRecord).toBe(true);
    expect(out.doPrint).toBe(true);
  });

  it('PURCHASE では逆に doSaleRecord が落ちる', () => {
    const out = reconcileActionFlags(ALL_ON, ALL_CHANNELS, 'PURCHASE');
    expect(out.doLedger).toBe(true);
    expect(out.doSaleRecord).toBe(false);
  });
});

describe('countEnabledActions — 販売は母数が 1 減る', () => {
  it('買い・売りとも 5 行（記入先が入れ替わるだけ）', () => {
    expect(countEnabledActions(ALL_ON, ALL_CHANNELS, 'SALE').total).toBe(5);
    expect(countEnabledActions(ALL_ON, ALL_CHANNELS, 'PURCHASE').total).toBe(5);
  });
});

describe('canEditSlipPhotos — 写真を足す/消してよいか（後端 assertPhotoMutable の鏡）', () => {
  it('作廃済みは変更させない', () => {
    expect(canEditSlipPhotos('VOID')).toBe(false);
  });

  it('それ以外の状態はすべて変更できる — 記帳済みでも物証は足せる', () => {
    // 写真は金額を動かさない。むしろ後から出てきた秤量票を足せるほうが帳簿に忠実
    expect(canEditSlipPhotos('SAVED')).toBe(true);
    expect(canEditSlipPhotos('PRINTED')).toBe(true);
    expect(canEditSlipPhotos('LEDGER_CONFIRMED')).toBe(true);
  });

  it('状態が分からないときは減らさない（最終的な門は後端の 409）', () => {
    expect(canEditSlipPhotos(undefined)).toBe(true);
    expect(canEditSlipPhotos(null)).toBe(true);
  });

  it('印刷の可否とは別の判断（片方を変えてももう片方は動かない）', () => {
    // 将来「再印刷は ADMIN のみ」のように印刷側が厳しくなっても、
    // 写真がそれを黙って継がないことの表明
    expect(canEditSlipPhotos('PRINTED')).toBe(canPrintSlip('PRINTED'));
    expect(canEditSlipPhotos('VOID')).toBe(canPrintSlip('VOID'));
  });
});

describe('後日払い: 実行の行から「出納帳へ記入」を消す（大王 2026-09-27）', () => {
  it('記入は無い・印刷と通知は残る・残ったフラグは false へ均す', () => {
    const keys = visibleActionOptions(null, 'PURCHASE', 'PAY_LATER').map((o) => o.key);
    expect(keys).not.toContain('doLedger');
    expect(keys).toContain('doPrint');
    const flags = reconcileActionFlags(
      { doPrint: true, doEmail: false, doLine: false, doSlack: false, doLedger: true, doSaleRecord: false },
      null, 'PURCHASE', 'PAY_LATER');
    expect(flags.doLedger).toBe(false);
    expect(countEnabledActions(flags, null, 'PURCHASE', 'PAY_LATER').total).toBe(keys.length);
  });

  it('現金・月結はこれまでどおり記入の行がある', () => {
    expect(visibleActionOptions(null, 'PURCHASE', 'CASH').map((o) => o.key)).toContain('doLedger');
    expect(visibleActionOptions(null, 'PURCHASE').map((o) => o.key)).toContain('doLedger');
  });
});
