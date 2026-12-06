import { describe, expect, it } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import { translate } from '../i18n';
import type { TranslationKey } from '../i18n/types';
import { AgentPrintError } from './slipAgentPrint';
import { PrintWindowError } from './printWindowError';
import { isRequestTimeout, markFailureReason, markRetryFor, printFailureNotice, type PrintMarkRetry } from './printFailure';

const t = (key: TranslationKey, params?: Record<string, string | number>) => translate('ja-JP', key, params);

function httpError(status: number, data?: unknown): AxiosError {
  const config = { headers: new AxiosHeaders() };
  return new AxiosError('x', 'ERR_BAD_RESPONSE', config, null,
    { status, statusText: '', headers: {}, config, data });
}
function timeoutError(): AxiosError {
  return new AxiosError('timeout of 15000ms exceeded', 'ECONNABORTED', { headers: new AxiosHeaders() });
}
function networkError(): AxiosError {
  return new AxiosError('Network Error', 'ERR_NETWORK', { headers: new AxiosHeaders() });
}

describe('printFailureNotice —— 段と原因で文と出口を決める（/evolve 段 1 A1/A5）', () => {
  it('🔴 受付を読む段で落ちたら赤い強制印刷を出す（裁定 92）', () => {
    const n = printFailureNotice(httpError(500, { message: '受付が見つかりません' }), { stage: 'reception', forced: false }, t);
    expect(n.offerForce).toBe(true);
    expect(n.text).toContain('受付が見つかりません');
    expect(n.text).toContain('署名なしで強制印刷');
    expect(n.traceKey).toBe('print.fail.reception.http500');
  });

  it('強制印刷の最中に受付の段で落ちても、もう一度強制印刷は出さない（同じ所で落ちる）', () => {
    const n = printFailureNotice(networkError(), { stage: 'reception', forced: true }, t);
    expect(n.offerForce).toBe(false);
    expect(n.text).not.toContain('署名なしで強制印刷');
    expect(n.traceKey).toBe('print.fail.reception.network');
  });

  it('受付の読み込みが待ち切れたら「応答がありません」と言う', () => {
    const n = printFailureNotice(timeoutError(), { stage: 'reception', forced: false }, t);
    expect(n.text).toContain('サーバーから応答がありません');
    expect(n.traceKey).toBe('print.fail.reception.timeout');
  });

  it('🔴 印刷画面が開かない・PDF が読めない・読み込みが終わらない、を「PDF生成に失敗しました」にしない（A5）', () => {
    for (const kind of ['windowBlocked', 'loadFailed', 'loadTimeout'] as const) {
      const n = printFailureNotice(new PrintWindowError(kind), { stage: 'output', forced: false }, t);
      expect(n.text).not.toBe(t('slip.print.pdfFailed'));
      expect(n.text).toBe(t(`slip.print.fail.window.${kind}`));
      expect(n.text).toContain('紙は出ていません');
      expect(n.offerForce).toBe(false); // 強制印刷も同じ PDF を通る —— 押しても同じ所で落ちる
      expect(n.traceKey).toBe(`print.fail.output.${kind}`);
    }
  });

  it('PDF の要求が待ち切れたら、それを言う（無期限に灰色のまま、にしない・A3）', () => {
    const n = printFailureNotice(timeoutError(), { stage: 'output', forced: false }, t);
    expect(n.text).toBe(t('slip.print.fail.pdfTimeout'));
    expect(n.offerForce).toBe(false);
    expect(n.traceKey).toBe('print.fail.output.timeout');
  });

  it('後端が理由を返したら、その理由を出す（作廃で 409 など）', () => {
    const n = printFailureNotice(httpError(409, { message: '伝票No.1 は作廃済みのため印刷できません。' }), { stage: 'output', forced: false }, t);
    expect(n.text).toContain('作廃済みのため印刷できません');
    expect(n.text).toContain('紙は出ていません');
    expect(n.traceKey).toBe('print.fail.output.http409');
  });

  it('代理の失敗は代理の文のまま・強制印刷は出さない', () => {
    const n = printFailureNotice(new AgentPrintError('notSent', 'PAPER_OUT'), { stage: 'output', forced: false }, t);
    expect(n.text).toBe(`${t('slip.print.agent.notSent')} (PAPER_OUT)`);
    expect(n.offerForce).toBe(false);
    const changed = printFailureNotice(new AgentPrintError('contextChanged'), { stage: 'reception', forced: false }, t);
    expect(changed.offerForce).toBe(false); // 別の客へ移った —— 元の客に強制印刷を出さない
    expect(changed.traceKey).toBe('print.fail.agent.contextChanged');
  });

  it('符号には文面も客の情報も入れない', () => {
    const n = printFailureNotice(new Error('田中様の伝票'), { stage: 'output', forced: false }, t);
    expect(n.traceKey).toBe('print.fail.output.other');
  });

  it('🔴 どの分岐の符号も後端の統計の安全な形（SlipForm.pcTraceBlock.guard が block の例外として頼る）', () => {
    const errs: unknown[] = [
      httpError(500, { message: '田中様' }), httpError(409), timeoutError(), networkError(), new Error('田中様の伝票'), 'x', null,
      new PrintWindowError('windowBlocked'), new PrintWindowError('loadFailed'), new PrintWindowError('loadTimeout'),
      new AgentPrintError('notSent', '田中様'), new AgentPrintError('contextChanged'),
    ];
    let count = 0;
    for (const err of errs) for (const stage of ['reception', 'output'] as const) for (const forced of [false, true]) {
      const { traceKey } = printFailureNotice(err, { stage, forced }, t);
      expect(traceKey).toMatch(/^[A-Za-z][\w.-]{0,60}$/);
      expect(traceKey).not.toContain('田中');
      count++;
    }
    expect(count).toBe(48);
  });
});

describe('isRequestTimeout', () => {
  it('timeout で切れた要求だけ（応答の在る失敗・切断は違う）', () => {
    expect(isRequestTimeout(timeoutError())).toBe(true);
    expect(isRequestTimeout(networkError())).toBe(false);
    expect(isRequestTimeout(httpError(504))).toBe(false);
    expect(isRequestTimeout(new Error('x'))).toBe(false);
  });

  // 変異検査 11-18: ETIMEDOUT を落としても・応答の有無を見なくても、上の 4 行は緑のままだった
  it('🔴 axios が ETIMEDOUT で切った要求も待ち切れ。応答が届いた後の ECONNABORTED は待ち切れではない', () => {
    expect(isRequestTimeout(new AxiosError('timeout of 15000ms exceeded', 'ETIMEDOUT', { headers: new AxiosHeaders() })),
      'transitional.clarifyTimeoutError の符号も待ち切れ').toBe(true);
    const config = { headers: new AxiosHeaders() };
    const answered = new AxiosError('aborted', 'ECONNABORTED', config, null, { status: 502, statusText: '', headers: {}, config, data: null });
    expect(isRequestTimeout(answered), '応答が在るなら後端の理由を言う（「応答がありません」と言わない）').toBe(false);
  });
});

describe('markRetryFor / markFailureReason —— 印刷済みの記録だけ届かなかった（A4）', () => {
  const retry: PrintMarkRetry = { slipId: 7, printedGroup: [{ id: 7, no: 100, seq: 1 }], wantLedger: true, wantSaleRecord: null, reason: 'x' };
  it('控えの伝票と窓の伝票が同じときだけ「記録を送り直す」窓', () => {
    expect(markRetryFor(retry, 7)).toBe(retry);
    expect(markRetryFor(retry, 8)).toBeNull();
    expect(markRetryFor(retry, null)).toBeNull();
    expect(markRetryFor(null, 7)).toBeNull();
  });
  it('待ち切れは「応答がありません」、それ以外は後端の理由', () => {
    expect(markFailureReason(timeoutError(), t)).toBe(t('slip.print.fail.noResponse'));
    expect(markFailureReason(httpError(409, { message: '版が古い' }), t)).toBe('版が古い');
  });
});
