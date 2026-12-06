import { describe, it, expect } from 'vitest';
import { newClientRequestKey } from './requestKey';
import { buildTabResetPatch } from './slipTabState';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import newSlipSrc from '../pages/NewSlip.tsx?raw';
import storeSrc from '../stores/useSlipTabStore.ts?raw';
import recoverySrc from './resolveSlipCustomer.ts?raw';
import { codeOnly, sourceMaterialProblems } from './testing/sourceGuards';

/**
 * M3（保存の冪等キー / V21）のガード。
 *
 * 「サーバーは保存済み・ブラウザはエラー」→ 再送 → 同じ取引が2枚、を防ぐ仕組みは
 * 3点セットで初めて成立する:
 *   1. 新規保存が clientRequestKey を送る（2つの独立経路の両方で）
 *   2. 失敗時はキーを保持し、再送で同じキーを使う（毎回新キーだと引き当て不能）
 *   3. 成功したらキーを破棄する（次の新しい伝票が前の伝票に引き当てられたら大惨事）
 * どれか1つでも欠けると静かに壊れるため、ソースの形で固定する。
 */
describe('newClientRequestKey', () => {
  it('毎回異なるキーを返す（衝突すると他人の伝票に引き当てられる）', () => {
    const keys = new Set(Array.from({ length: 100 }, () => newClientRequestKey()));
    expect(keys.size).toBe(100);
  });

  it('後端の列幅 VARCHAR(64) に収まる', () => {
    for (let i = 0; i < 20; i++) {
      expect(newClientRequestKey().length).toBeLessThanOrEqual(64);
    }
  });
});

describe('冪等キーの3点セットが両方の保存経路に存在する', () => {
  it('1. 両経路の新規保存がキーを送る', () => {
    expect(slipFormSrc).toContain('clientRequestKey: requestKey');
    expect(newSlipSrc).toContain('clientRequestKey: requestKey');
  });

  it('2. 既にキーがあれば再利用する（?? で新規発行はフォールバックのみ）', () => {
    expect(slipFormSrc).toContain('currentTab.clientRequestKey ?? newClientRequestKey()');
    expect(newSlipSrc).toContain('tab.clientRequestKey ?? newClientRequestKey()');
  });

  it('3. 保存成功（markTabSaved）でキーを破棄する', () => {
    // 'clientRequestKey: null' はタブ既定値（createEmptyTab）にもあるため、
    // ファイル全体への toContain では markTabSaved から破棄を消しても緑のまま（漏红）。
    // markTabSaved 関数のスライスに限定して検査する。
    // indexOf だと Store インターフェースの型宣言（markTabSaved: (…) => void;）に
    // 当たってしまう。実装は後方にあるので lastIndexOf で拾う。
    const start = storeSrc.lastIndexOf('markTabSaved:');
    const end = storeSrc.indexOf('markTabError:', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(storeSrc.slice(start, end)).toContain('clientRequestKey: null');
  });

  it('4. クリア/タブリセット（buildTabResetPatch）でもキーを破棄する', () => {
    // クリア＝この保存試行の放棄。旧キーが残ると、次の全く別の伝票の create が
    // 旧キーで後端に引き当てられ、旧伝票が返って新しい取引が保存されない。
    expect(buildTabResetPatch()).toHaveProperty('clientRequestKey', null);
  });

  it('5. 下書きから開いたタブは payload 内の旧キーを持ち込まない（addTabFromDraft で剥離）', () => {
    const start = storeSrc.lastIndexOf('addTabFromDraft:');
    const end = storeSrc.indexOf('set(state', start);
    expect(start).toBeGreaterThan(-1);
    expect(storeSrc.slice(start, end)).toContain('clientRequestKey: null');
  });

  it('6. 「保存して閉じる」の再試行はスナップショットではなく store の現在値からキーを読む', () => {
    // closeConfirm.unsaved はダイアログを開いた時点のスナップショット。
    // そのまま読むと前回試行で発行したキーが見えず、毎回新キー＝冪等が無効化される。
    expect(newSlipSrc).toContain('useSlipTabStore.getState().tabs.find');
  });
});

describe('L6: 隠し顧客登録の書き戻し（重複顧客・リンク欠落防止）', () => {
  it('両経路とも、自動登録した customerId をタブ状態へ書き戻す', () => {
    // SlipForm は updateFields、NewSlip は store 直接 — どちらも customerId を書き戻す patch があること。
    // 新規作成した顧客は必ず非買家なので customerIsSalesPartner: false も同じ patch で書く
    // （utils/slipTypeGuard.ts — 取引区分の誤選択チェックの判定材料）。
    // ⚠️ 1 行の逐字ではなく**書き戻しブロックの中身**を見る。逐字に縛ると、同じ patch へ
    // 項目を1つ足しただけ（登録番号の控え等）で落ちる守衛になる。
    const slipFormWriteBack = slipFormSrc.slice(
      slipFormSrc.indexOf('updateFields(tabId, {', slipFormSrc.indexOf('customerApi.create(newCustomerPayload(currentTab))')),
    ).slice(0, 500);
    expect(slipFormWriteBack).toContain('customerId: custRes.data.id');
    expect(slipFormWriteBack).toContain('customerIsSalesPartner: false');

    const newSlipWriteBack = newSlipSrc.slice(
      newSlipSrc.indexOf('updateTabFields(tab.id, {', newSlipSrc.indexOf('customerApi.create(')),
    ).slice(0, 500);
    expect(newSlipWriteBack).toContain('customerId: custRes.data.id');
    expect(newSlipWriteBack).toContain('customerIsSalesPartner: false');
  });

  it('両保存経路が同じ厳密な復旧処理を待ち、曖昧な顧客のまま保存しない', () => {
    // 実際の一致・衝突・番号保持は resolveSlipCustomer.test.ts と両画面の実描画テストが守る。
    // ここは「共有処理を片方の保存経路だけ外す」という結線の退行を検出する。
    for (const [source, tab] of [[slipFormSrc, 'currentTab'], [newSlipSrc, 'tab']]) {
      const code = codeOnly(source);
      expect(code).toContain(`const match = await recoverSlipCustomer(${tab}, error,`);
      expect(code).toMatch(/await recoverSlipCustomer\([^;]+;\s*request\.customerId = match\.id;/);
    }
    expect(sourceMaterialProblems('resolveSlipCustomer.ts', recoverySrc)).toEqual([]);
    const recovery = codeOnly(recoverySrc);
    expect(recovery).toContain('await customerApi.searchByPlateExact(tab.plateNo)');
    expect(recovery).toContain('matchesSlipCustomerIdentity(tab, customer)');
    expect(recovery).toContain('if (matches.length !== 1) throw new SlipCustomerResolutionError(message)');
  });
});
