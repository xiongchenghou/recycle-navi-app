import { describe, it, expect } from 'vitest';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import { codeOnly, sourceMaterialProblems } from './testing/sourceGuards';

/**
 * 「実行オプションの記帳を切っても、印刷が ON なら記帳されてしまう」の再発防止。
 *
 * <p><b>2026-08-18 大王の指摘</b>:「買货为什么要加一个记账按钮，是因为我可能只想打印，
 * 而不再次记账。说实话，<b>这个功能你并没有实现</b>」。実測すると:</p>
 * <ul>
 *   <li>`setPendingActions({... ledger: flags.doLedger })` で意思は<b>書かれていた</b></li>
 *   <li>しかし `pendingActions` を<b>読む側が一行も無かった</b>（全文で宣言と代入のみ）</li>
 *   <li>`handlePrintConfirmSuccess` は<b>無条件</b>に記帳確認ダイアログを開き、
 *       7 秒後に自動記帳していた</li>
 * </ul>
 *
 * <p>⚠️ この欠陥は <b>grep では見つけにくい</b>。setter が大文字 `setPendingActions` なので
 * `grep pendingActions` に当たらず「1 箇所しか無い＝使われていない」と読み違える
 * （`newCustPlate` の setter が大文字 N で生き残っていた 2026-08-16 と同じ形）。</p>
 *
 * <p>描画テストが無い画面なので、字面で固定する。</p>
 */

const CODE = codeOnly(slipFormSrc);

/** from から to の手前までを切り出す */
function between(src: string, from: string, to: string): string {
  const i = src.indexOf(from);
  expect(i, `目印が見つからない: ${from}`).toBeGreaterThan(-1);
  const j = src.indexOf(to, i + from.length);
  expect(j, `終端が見つからない: ${to}`).toBeGreaterThan(-1);
  return src.slice(i, j);
}

describe('前提: 材料とコメント除去が壊れていない', () => {
  it('SlipForm.tsx が読めていて、除去でコードが消えていない', () => {
    expect(sourceMaterialProblems('SlipForm.tsx', slipFormSrc)).toEqual([]);
  });

  it('コメントだけ落ちて、コードは残る', () => {
    expect(CODE).toContain('handlePrintConfirmSuccess');
    expect(CODE).toContain('pendingLedgerRef');
    // 注意書き（このコミットで足した説明文）は消えている
    expect(CODE).not.toContain('読んだら必ず消す');
  });
});

describe('記帳の意思が印刷確認まで運ばれ、読まれる', () => {
  it('意思を運ぶ入れ物がある', () => {
    expect(CODE).toContain('pendingLedgerRef');
  });

  it('「実行」の印刷分岐で意思を書き込む', () => {
    const printBranch = between(CODE, 'if (flags.doPrint) {', 'else if (flags.doLedger)');
    expect(printBranch).toContain('pendingLedgerRef.current = flags.doLedger');
  });

  it('印刷成功のハンドラが意思を<b>読む</b>（書きっぱなしにしない）', () => {
    const handler = between(CODE, 'const handlePrintConfirmSuccess', 'const handlePrintConfirmFail');
    expect(handler).toContain('pendingLedgerRef.current');
    // 記録の送り直し（/evolve 段 1 A4）のときは 1 回目に読んだ意思を控えから使う（printFailure の PrintMarkRetry）
    expect(handler).toMatch(/const wantLedger = markRetry \? markRetry\.wantLedger : pendingLedgerRef\.current/);
  });

  it('読んだら同じハンドラの中で消す（次の単独印刷へ漏らさない）', () => {
    const handler = between(CODE, 'const handlePrintConfirmSuccess', 'const handlePrintConfirmFail');
    const afterRead = handler.slice(handler.indexOf('const wantLedger'));
    expect(afterRead).toContain('pendingLedgerRef.current = null');
  });

  it('記帳が OFF なら記帳確認を開かない分岐がある', () => {
    // 紙の後の流れは openPrintFollowUp に一本化（「印刷できた」と強制印刷の「送り直す」で同じ判断・Codex P1 #970）
    const handler = between(CODE, 'const handlePrintConfirmSuccess', 'const handlePrintConfirmFail');
    expect(handler).toContain('openPrintFollowUp({ slipId, printedGroup, wantLedger, wantSaleRecord })');
    const followUp = between(CODE, 'const openPrintFollowUp', 'const forcedFollowUpRef');
    expect(followUp).toContain('wantLedger === false');
    // 分岐は記帳確認を開く行より<b>前</b>になければ意味が無い
    const guardAt = followUp.indexOf('wantLedger === false');
    const openAt = followUp.indexOf('setLedgerConfirmSlip({ id: slipId');
    expect(guardAt).toBeGreaterThan(-1);
    expect(openAt).toBeGreaterThan(guardAt);
  });

  it('ロック済みツールバーの再印刷は記帳・売鉄計上を明示的に行わない', () => {
    // ⚠️ 目印にコメントを使わないこと — codeOnly が落とすので必ず「見つからない」になる
    //    （このテストを書いたとき実際に踏んだ）。
    const toolbar = between(CODE, 'if (action.print) {', 'handlePrint();');
    expect(toolbar).toContain('pendingLedgerRef.current = false');
    expect(toolbar).toContain('pendingSaleRecordRef.current = false');
  });

  it('もともとロック済みの再印刷だけが業務状態を更新する処理へ入らない', () => {
    const handler = between(CODE, 'const handlePrintConfirmSuccess', 'const handlePrintConfirmFail');
    const reprintGuardAt = handler.indexOf('isReprintStatus(currentTabBeforeFinalize?.slipStatus)');
    const markPrintedAt = handler.indexOf('slipApi.markPrinted');
    expect(reprintGuardAt).toBeGreaterThan(-1);
    expect(markPrintedAt).toBeGreaterThan(reprintGuardAt);
    // 初回印刷の物理的な再試行も printConfirmType=REPRINT になるため、これだけで
    // 業務確定を飛ばすと SAVED のまま紙だけ出てしまう。
    expect(handler).not.toContain("if (printConfirmType === 'REPRINT')");
  });

  it('印刷応答の支払方法同期は既に立っている dirty を消さない', () => {
    const handler = between(CODE, 'const handlePrintConfirmSuccess', 'const handlePrintConfirmFail');
    expect(handler).toContain('const isDirtyBeforePrintSync');
    expect(handler).toContain('isDirty: isDirtyBeforePrintSync');
  });

  it('送信・印刷回数のメタデータ同期も最新の dirty を保つ', () => {
    const helper = between(CODE, 'const updateActionsDoneWithoutDirty', 'const continueExecuteActions');
    expect(helper).toContain('useSlipTabStore.getState()');
    expect(helper).toContain('isDirty: current?.isDirty ?? false');
  });
});

describe('「実行後に既定へ戻ります」を嘘にしない', () => {
  it('印刷 ON の分岐でも reset() が呼ばれる', () => {
    // ⚠️ ここが 1 行欠けていたのが元の姿。印刷 ON = 日常の経路なので、
    //    メニュー下の注記は<b>ほとんどの実行で嘘</b>だった。
    const printBranch = between(CODE, 'if (flags.doPrint) {', 'else if (flags.doLedger)');
    expect(printBranch).toContain('resetActionFlags()');
  });

  it('意思の控えは reset() より先に取る（reset が既定へ戻す前に）', () => {
    const printBranch = between(CODE, 'if (flags.doPrint) {', 'else if (flags.doLedger)');
    const snapAt = printBranch.indexOf('pendingLedgerRef.current = flags.doLedger');
    const resetAt = printBranch.indexOf('resetActionFlags()');
    expect(snapAt).toBeGreaterThan(-1);
    expect(resetAt).toBeGreaterThan(snapAt);
  });

  it('4 つの分岐すべてで reset() が呼ばれる', () => {
    // 分岐: ①印刷あり ②印刷なし+売鉄記録へ記入(V48) ③印刷なし+出納帳へ記入 ④全部なし
    // 増やしたら必ずここも増える —— 「新しい分岐だけ reset を書き忘れる」が
    // まさに①で起きていた形なので、数で締める。
    // ⚠️ 分岐の本体は continueExecuteActions が持つ（handleExecuteActions は
    // 取引区分の確認待ちを扱う薄い入口 — utils/slipTypeGuard.ts 導入時に分離した）。
    const body = between(CODE, 'const continueExecuteActions', 'const origHandlePrintConfirmSuccess');
    expect(body.match(/ resetActionFlags\(\);/g) ?? []).toHaveLength(4);
  });
});

describe('販売伝票では記帳の行を出さない（配線）', () => {
  it('visibleActionOptions に伝票区分を渡している', () => {
    // 後日払い（09-27）も記入の行を消すので支払方法も渡す
    expect(CODE).toMatch(/visibleActionOptions\(\s*channelStatus,\s*tab\?\.slipType,\s*tab\?\.paymentMethod\s*\)/);
  });

  it('reconcileActionFlags にも渡している', () => {
    const memo = between(CODE, 'reconcileActionFlags(', 'const [executing');
    expect(memo).toContain('tab?.slipType');
  });

  it('伝票区分が依存配列に入っている（切り替えても行が更新される）', () => {
    // 依存に無いと、仕入タブで開いた行の並びが販売タブへ切り替えても残る
    expect(CODE).toMatch(/\[channelStatus, tab\?\.slipType, tab\?\.paymentMethod\]/);
    expect(CODE).toMatch(/channelStatus, tab\?\.slipType, tab\?\.paymentMethod\]\s*\n?\s*\);/);
  });
});

describe('記帳されなかった理由を握りつぶさない', () => {
  it('後端の ledgerMessage を読んでいる', () => {
    expect(CODE).toContain('ledgerMessage');
  });
});
