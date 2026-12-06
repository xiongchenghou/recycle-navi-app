import { describe, it, expect } from 'vitest';
import SlipFormSource from './SlipForm.tsx?raw';
import { codeOnly } from '../utils/testing/sourceGuards';

/**
 * 外場へ戻してある間は刷らない・保存しない（大王 10-18 Q1「先不能印，留取消出口」）。
 * 釦の disabled は描画テストが見る。ここは釦を通らない入口（F8・自動印刷・Ctrl+S・Enter の行追加）と、初回印刷の外場への伝達を字面で止める。
 */
describe('開単頁: 外場へ戻してある間の門', () => {
  const code = codeOnly(SlipFormSource);
  // 開単の軌跡（記録だけ・止め方は変えない）の 1 行が門の前に入ってよい
  const blocked = /if \(isFieldReturned\(.+?\)\) \{ (?:getPcTrace\(pcTraceKeyRef\.current\)\?\.block\('(?:PRINT|SAVE)', '[\w.]+'\); )?toast\.error\(t\('field\.band\.printBlocked'\)\); return; \}/;
  const body = (start: RegExp, len = 1200) => { const i = code.search(start); expect(i).toBeGreaterThan(-1); return code.slice(i, i + len); };
  it('印刷の本体（F8・自動印刷・強制印刷も通る）。外すのは赤い「署名なしで強制印刷」の間だけ（D 草稿 v2）', () => {
    expect(body(/const handlePrint = useCallback\(async \(\) => \{/, 600))
      .toMatch(/if \(isFieldReturned\(.+?\) && !fieldForceRef\.current\) \{ (?:getPcTrace\(pcTraceKeyRef\.current\)\?\.block\('(?:PRINT|SAVE)', '[\w.]+'\); )?toast\.error\(t\('field\.band\.printBlocked'\)\); return; \}/);
  });
  it('🔴 赤い強制印刷: 戻してあるときだけ門を外し、終わったら必ず閉じる（finally）', () => {
    expect(body(/const runFieldForcePrint = useCallback\(async \(\) => \{/, 500))
      .toMatch(/if \(!isFieldReturned\(current\)\) return;[\s\S]*?fieldForceRef\.current = true;\s*try \{ await runForcePrint\(\); \} finally \{ fieldForceRef\.current = false; \}/);
  });
  it('🔴 もう強制印刷した（印刷済みの記録だけ届かない）なら 2 枚目は刷らない（T 実測 10-19 C）', () => {
    // 門と刷り始めの間に挟んでよいのは位置の控え（V164）だけ —— 刷る・保存する呼び出しは挟まない
    const gate = body(/const runFieldForcePrint = useCallback\(async \(\) => \{/, 1600)
      .match(/if \(fieldForcedMarkUnsent\(current\)\) return;([\s\S]*?)fieldForceRef\.current = true;/);
    expect(gate).not.toBeNull();
    expect(gate![1]).not.toMatch(/runForcePrint|handlePrint|performSave|await /);
  });
  it('🔴 mark-printed が落ちたら控えを残して返る（赤い釦を引っ込める）—— 時刻は強制印刷の時刻', () => {
    expect(body(/const handlePrintConfirmSuccess = useCallback\(async \(\) => \{/, 16000))
      .toMatch(/\} catch \(err\) \{[\s\S]{0,200}if \(forcedField\) \{\s*forcedFollowUpRef\.current = \{ slipId, printedGroup, wantLedger, wantSaleRecord \};\s*useSlipTabStore\.getState\(\)\.patchFieldWork\(tabId, forcedWhileReturnedPatch\(forcedAt, useAuthStore\.getState\(\)\.operatorName\)\);[\s\S]{0,120}return;/);
  });
  it('🔴 帯の時刻は備考と同じ —— 後端が保存で書いた強制印刷の時刻（T 実測 10-19 D）', () => {
    expect(body(/const handlePrintConfirmSuccess = useCallback\(async \(\) => \{/, 6000))
      .toMatch(/const forcedAt = forcedPrintAtMs\(useSlipTabStore\.getState\(\)\.getTab\(tabId\)\) \?\? Date\.now\(\);/);
  });
  it('🔴「印刷済みを送り直す」は刷らない —— mark-printed（来場付き）だけ', () => {
    const retry = body(/const retryFieldForcedMark = useCallback\(async \(\) => \{/, 3000).split('const handlePrintConfirmSuccess')[0];
    expect(retry).toMatch(/if \(!fieldForcedMarkUnsent\(current\)/);
    expect(retry).toMatch(/slipApi\.markPrinted\(current\.savedSlipId, undefined, field\.workId, field\.forcedSeen\)/);
    expect(retry).not.toMatch(/handlePrint|runForcePrint|printPdf|agentPrint/);
    expect(retry).toMatch(/setSlipStatus\(tabId, 'PRINTED'\);\s*void notifyFieldPrinted\(tabId\)/);
  });
  it('🔴「送り直す」は続きの枚でまだ印刷済みになっていないもの（SAVED）も一緒に印刷済みにする —— 1 枚目の後・状態を印刷済みにする前（A #970 変異 retrycont）', () => {
    const retry = body(/const retryFieldForcedMark = useCallback\(async \(\) => \{/, 3000).split('const handlePrintConfirmSuccess')[0];
    const loop = retry.match(/for \(const c of \(current\.continuationSlips \?\? \[\]\)\.filter\(x => x\.status === 'SAVED'\)\) \{([\s\S]*?)\n\s*\}/);
    expect(loop).not.toBeNull();
    expect(loop![1]).toMatch(/const r2 = await slipApi\.markPrinted\(c\.slipId\);/);
    expect(loop![1]).toMatch(/setContinuationStatus\(tabId, c\.slipId, r2\.data\?\.status \?\? 'PRINTED', r2\.data\?\.version\);/);
    const at = retry.indexOf(loop![0]);
    expect(retry.indexOf('slipApi.markPrinted(current.savedSlipId')).toBeLessThan(at);
    expect(at).toBeLessThan(retry.indexOf("setSlipStatus(tabId, 'PRINTED')"));
  });
  it('🔴「送り直す」が通ったら紙の後の流れ（出納帳／売鉄記録の確認）を続ける —— 刷ったときの意思、控えが無ければ確認を出す（Codex P1 #970）', () => {
    const retry = body(/const retryFieldForcedMark = useCallback\(async \(\) => \{/, 3000).split('const handlePrintConfirmSuccess')[0];
    const ok = retry.slice(retry.indexOf("toast.success(t('field.band.markRetried'"), retry.indexOf('} catch (err) {'));
    expect(ok).toMatch(/const kept = forcedFollowUpRef\.current\?\.slipId === current\.savedSlipId \? forcedFollowUpRef\.current : null;/);
    expect(ok).toMatch(/forcedFollowUpRef\.current = null;\s*openPrintFollowUp\(kept \?\? \{/);
    expect(ok).toMatch(/wantLedger: null, wantSaleRecord: null/);   // null＝安全側（確認を出す）
    expect(retry.slice(retry.indexOf('} catch (err) {'), retry.indexOf('} finally {'))).not.toMatch(/openPrintFollowUp/);   // 送り直しが落ちたら進まない
  });
  it('🔴 刷った伝票は（戻し中の強制印刷でも普通の印刷でも）mark-printed に来場を付けて外場も閉じる（裁定 116・10-30）', () => {
    // 付けるか・位置を付けるかの判断は utils の fieldWorkToMarkOnPrint（fieldLaunch.test.ts）
    expect(body(/const handlePrintConfirmSuccess = useCallback\(async \(\) => \{/, 6000))
      .toMatch(/const printField = fieldWorkToMarkOnPrint\(currentTabBeforeFinalize\);\s*const res = printField\s*\? await slipApi\.markPrinted\(slipId, undefined, printField\.workId, printField\.seen, PRINT_MARK_TIMEOUT_MS\)/);
  });
  it('🔴 戻したまま強制印刷する前（保存の前）に、PC が取り込んでいた外場の位置を控える（V164・T 実測 10-19 A）', () => {
    const run = body(/const runFieldForcePrint = useCallback\(async \(\) => \{/, 1600);
    expect(run).toMatch(/patchFieldWork\(tabId, \{ forcedSeen: fieldForcedSeenOf\(current!\.fieldWork!\) \}\);[\s\S]{0,80}fieldForceRef\.current = true;\s*try \{ await runForcePrint\(\)/);
    // 2 枚目を止める門より後（控えを上書きしない）
    expect(run.indexOf('if (fieldForcedMarkUnsent(current)) return;')).toBeLessThan(run.indexOf('forcedSeen: fieldForcedSeenOf'));
  });
  it('🔴 mark-printed の札を控えに渡す（MARKED で印刷済み・FINAL で諦める —— 判断は utils の forcedWhileReturnedPatch）', () => {
    expect(body(/const handlePrintConfirmSuccess = useCallback\(async \(\) => \{/, 8000))
      .toMatch(/if \(forcedField\) \{\s*useSlipTabStore\.getState\(\)\.patchFieldWork\(tabId,\s*forcedWhileReturnedPatch\(forcedAt, [^,]+, res\.data\?\.fieldPrintMark\)\);/);
  });
  it('実行（保存＋印刷）', () => {
    expect(body(/runExecuteActionsRef\.current = async \(\) => \{/, 400)).toMatch(blocked);
  });
  it('Ctrl+S', () => {
    expect(body(/e\.key\.toLowerCase\(\) === 's'/, 500)).toMatch(blocked);
  });
  it('Enter の行追加', () => {
    expect(code).toMatch(/route\.kind === 'addRow' && guardEdit\(\) && !isFieldReturned\(/);
  });
  it('初回印刷の直後に外場へ「印刷済み」を伝える（落ちても印刷は止めない）', () => {
    expect(code).toMatch(/setSlipStatus\(tabId, 'PRINTED'\);[\s\S]{0,400}void notifyFieldPrinted\(tabId\)\.catch\(\(\) => undefined\);/);
  });
});
