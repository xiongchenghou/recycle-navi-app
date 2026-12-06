import { describe, it, expect } from 'vitest';
import slipFormSrc from './SlipForm.tsx?raw';
import { codeOnly, sliceAround, sourceMaterialProblems } from '../utils/testing/sourceGuards';

/**
 * 便6: 客が申告した連絡先が、<b>本当に顧客主档まで届くか</b>を源码で釘付けにする。
 *
 * <h2>🔴 守っている壊れ方</h2>
 *
 * <p>① <b>呼ばれなくなる</b> —— V111 で列を足したのに書き手を作らなかったのと同じ形。
 * 列も端点も純関数も在るのに、収下の所で 1 行呼び忘れるだけで
 * <b>何も起きない・何も赤くならない</b>（`last-hop-never-connected`）。</p>
 *
 * <p>② <b>黙って何もしない呼びが戻ってくる</b> —— 便5 は住所を
 * {@code customerApi.update(id, { address })} で書こうとしていたが、後端は
 * {@code profileFieldsUpdate} が無いと住所を一切書かない。<b>成功が返り、画面は
 * 「控えました」と言い、DB は変わらない</b>。同じ形を二度作らないために、
 * 法人の書き戻しの中に主档 PUT が居ないことを見る。</p>
 */
const code = codeOnly(slipFormSrc);

describe('前提: 材料と切り出しが壊れていない', () => {
  it('ソースが読めていて、コメント除去がコードを食っていない', () => {
    expect(sourceMaterialProblems('SlipForm.tsx', slipFormSrc)).toEqual([]);
  });

  it('陽性対照: 収下の処理と書き戻しの関数が実在する', () => {
    expect(code).toContain('const handleCounterCollected');
    expect(code).toContain('const applyCounterDeclaredFill');
  });
});

describe('🔴 申告の連絡先は主档まで届く', () => {
  it('収下したときに呼ぶ（ここを落とすと機能が一度も起きない）', () => {
    const collected = sliceAround(code, 'const handleCounterCollected', 0, 1200);
    expect(collected).toContain('applyCounterCollectedWrites(s)');
    // 書き戻しは門（applyCounterCollectedWrites）の中からだけ。門の判断そのものは counterKnownCustomerBinding.test.ts
    const writes = sliceAround(code, 'const applyCounterCollectedWrites', 0, 1600);
    // 職業の同期は撤去済み（大王 2026-10-08 ⑥）—— 申告そのものを s.submittedJson のまま渡す
    expect(writes).toContain('applyCounterDeclaredFill(s.submittedJson, s.id)');
    expect(writes).not.toContain('withSyncedOccupation');
  });

  /* 🔴 本番 2026-09-25 13:50（大王の実測）: 初めての客は「収下」の時点でまだ顧客が無いので、
     applyCounterDeclaredFill は customerId が空で黙って帰る。顧客は後の「保存」で newCustomerPayload から
     作られるが、あれは電話を持たない —— 申告した電話が主档へ一度も入らず、次の来店で回填できなかった（46684）。
     保存で新客を作ったら、覚えておいた収下の申告を同じ門（applyCounterCollectedWrites）から流し直す。 */
  it('収下が先・新客の作成が後でも、申告を新しい顧客へ書き戻す', () => {
    const collected = sliceAround(code, 'const handleCounterCollected', 0, 1200);
    expect(collected).toContain('collectedCounterSessionRef.current = s');
    const save = sliceAround(code, 'const performSave', 0, 30000);
    const created = save.indexOf('customerApi.create(newCustomerPayload(currentTab))');
    expect(created).toBeGreaterThan(-1);
    const replay = save.indexOf('applyCounterDeclaredFill(', created);
    expect(replay, '新客を作った後に収下の申告を流し直していない').toBeGreaterThan(created);
  });

  /* 🔴 総指揮 0 の審査（2026-09-25 #279）: 保存後に門ごと（applyCounterCollectedWrites）流し直すと
     applyCounterPlate も再び走り、収下の後で操作員が直した地名・分類・かなを<b>申告の値へ黙って戻し</b>、
     それが新客の主档へ入る（主档と伝票が食い違う）。保存後に補うのは電話（申告の連絡先）だけ。
     別人と確かめた受付なら書かない門（counterCollectedWriteConflict）は保存後も通す。 */
  it('保存後の補いは電話だけ —— ナンバーは書き直さない', () => {
    const save = sliceAround(code, 'const performSave', 0, 30000);
    const created = save.indexOf('customerApi.create(newCustomerPayload(currentTab))');
    expect(created).toBeGreaterThan(-1);
    const after = save.slice(created);
    expect(after).not.toContain('applyCounterCollectedWrites(');
    expect(after).not.toContain('applyCounterPlate(');
    const replay = after.indexOf('applyCounterDeclaredFill(');
    const gate = after.indexOf('counterCollectedWriteConflict(');
    expect(gate, '保存後の補いが別人の門を通っていない').toBeGreaterThan(-1);
    expect(gate).toBeLessThan(replay);
  });

  it('専用の口（fill）へ送る —— 5 項目まとめて書く PUT へ相乗りしない', () => {
    const fill = sliceAround(code, 'const applyCounterDeclaredFill', 0, 2400);
    expect(fill).toContain('customerApi.fillDeclaredFields(');
    expect(fill).toContain('planCounterDeclaredFill(');
    // 相乗りは即ち「生年月日・証件番号・郵便番号が黙って NULL」
    expect(fill).not.toContain('customerApi.update(');
  });

  /* 🔴 2026-09-25 本地 E2E ①: 受付を名乗らないと、後端は「証件で A と確かめた受付の申告を B へ書く」を
     見分けられない（前端の門が外れた日に A の電話が B の主档へ入る）。車牌は今回の伝票だけに保持し主档へ戻さない。 */
  it('どの受付の申告かを後端へ名乗る（証明書の人と違う書き先を後端が断れるように）', () => {
    const fill = sliceAround(code, 'const applyCounterDeclaredFill', 0, 2400);
    expect(fill).toContain('counterSessionId: sessionId');
    const plate = sliceAround(code, 'const applyCounterPlate', 0, 1800);
    expect(plate).toContain('planPlateMasterWrite(');
    expect(plate).toContain("updateField(tabId, 'pendingPlateRegion'");
    expect(plate).not.toContain('customerApi.updatePlateDetails(');
  });

  /* 以前は 8 秒のトースト（counterFill.phoneKept）で消えていた。BOARD #43（大王 2026-09-26 15:4x）から
     変更カードが前後を「確認した」まで残す。カードの中身の判断は counterChanges.test.ts。 */
  it('埋まらなかった電話は黙って捨てない（変更カードで前後を見せる）', () => {
    const fill = sliceAround(code, 'const applyCounterDeclaredFill', 0, 2400);
    expect(fill).toContain('return { filled: data.filled, kept: data.kept }');
    const writes = sliceAround(code, 'const applyCounterCollectedWrites', 0, 2400);
    // 書き戻す前の主档を読んでから書く（後に読むと、埋めた電話が「前から在った」に化ける）
    const before = writes.indexOf('customerApi.getById(');
    const fillAt = writes.indexOf('await applyCounterDeclaredFill(');
    expect(before).toBeGreaterThan(-1);
    expect(fillAt).toBeGreaterThan(before);
    expect(writes).toContain('buildCounterChanges(');
    expect(writes).toContain('setCounterChanges(');
    expect(code).toContain('<CounterChangesCard');
  });

  /**
   * 🔴 便5 が踏んだ「黙って何もしない呼び」を二度と生やさない。
   * 主档の列は `/declared-fields`（fill）か、5 項目そろえた `profileFieldsPatch` 経由だけ。
   */
  it('法人の書き戻しは主档へ PUT しない（担当者の行だけを触る）', () => {
    const corporate = code.slice(code.indexOf('const applyCounterCorporate'), code.indexOf('const applyCounterDeclaredFill'));
    expect(corporate).toContain('customerApi.updateContact(');   // 陽性対照
    expect(corporate).not.toContain('customerApi.update(');
  });
});
