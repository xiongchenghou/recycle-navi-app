import { describe, expect, it } from 'vitest';
import type { CounterDetailsReceipt, CounterSession } from '../api/counter';
import { translate, type TranslateParams, type TranslationKey } from '../i18n';
import { counterPrintReadyRevision } from './counterStrip';
import { autoPrintIdentity, type AutoPrintCandidate } from './slipAutoPrint';
import { counterAutoPrintPreparationIdentity, type CounterAutoPrintPreparationInput } from './counterAutoPrintPreparation';
import { printCue, printCueWaitingKey } from './printCue';
import { counterAutoCollect } from './counterAutoCollect';
import { railOverrideHint } from './railCheckout';
import type { SlipTabState } from '../types';
import { COUNTER_PRINT_TRIGGERS, counterPrintTriggerToSend, formatCounterPrintTriggerTime } from './counterPrintTrigger';

/**
 * 受付（買取）の伝票を刷る時機（大王 2026-11-24 問答卡: 2 档・既定は「署名＋明細送信済み」・全店で 1 つ・法人も同じ）。
 * 'SIGNED' ＝客が署名し、今の明細を iPad へ送ってあれば、確認の前でも刷る（自動印刷・青い合図・未保存の準備）。
 * 'CONFIRMED'／欠落 ＝従来どおり客の確認を待つ。
 */
const t = (key: TranslationKey, params?: TranslateParams) => translate('ja-JP', key, params);

/** 署名済み・明細 r1（合計 100）を送信済み・まだ確認していない受付 */
const signedNotConfirmed = (over: Partial<CounterSession> = {}): CounterSession => ({
  id: 'S', mode: 'PURCHASE', pcTabKey: 'tab-A', status: 'IN_PROGRESS', signedAt: '2026-11-24T10:00:00',
  details: { rev: 'r1', total: 100 }, printTrigger: 'SIGNED', ...over,
});
const confirmed = (over: Partial<CounterSession> = {}): CounterSession => signedNotConfirmed({
  status: 'COMPLETED', detailsConfirmedAt: '2026-11-24T10:01:00',
  details: { rev: 'r1', total: 100, confirmedRev: 'r1', confirmedTotal: 100 }, ...over,
});

describe('counterPrintReadyRevision（いま刷ってよい明細の版）', () => {
  it('🔴 署名後の档: 署名済み＋今の明細を送信済みなら、確認の前でもその版', () => {
    expect(counterPrintReadyRevision(signedNotConfirmed())).toBe('r1');
  });
  it('🔴 確認後の档・档が欠けた旧い応答: 確認の前は刷らない（先に刷る側へ倒さない）', () => {
    expect(counterPrintReadyRevision(signedNotConfirmed({ printTrigger: 'CONFIRMED' }))).toBeNull();
    expect(counterPrintReadyRevision(signedNotConfirmed({ printTrigger: undefined }))).toBeNull();
  });
  it('どの档でも、客が確認した版は刷ってよい（従来と同じ）', () => {
    expect(counterPrintReadyRevision(confirmed())).toBe('r1');
    expect(counterPrintReadyRevision(confirmed({ printTrigger: 'CONFIRMED' }))).toBe('r1');
    expect(counterPrintReadyRevision(confirmed({ printTrigger: undefined }))).toBe('r1');
  });
  it('署名がまだ・明細を送っていない・合計が無い・終わった受付は刷らない', () => {
    expect(counterPrintReadyRevision(signedNotConfirmed({ signedAt: undefined }))).toBeNull();
    expect(counterPrintReadyRevision(signedNotConfirmed({ details: undefined }))).toBeNull();
    expect(counterPrintReadyRevision(signedNotConfirmed({ details: { rev: 'r1' } }))).toBeNull();
    for (const status of ['PENDING', 'EXPIRED', 'CANCELLED', 'SUSPENDED'] as const)
      expect(counterPrintReadyRevision(signedNotConfirmed({ status }))).toBeNull();
  });
  it('🔴 客が一度確認した後に送り直した版は、確認し直すまで刷らない（後端の印刷の門と同じ線）', () => {
    expect(counterPrintReadyRevision(signedNotConfirmed({
      details: { rev: 'r2', total: 120, confirmedRev: 'r1', confirmedTotal: 100 } }))).toBeNull();
    expect(counterPrintReadyRevision(signedNotConfirmed({
      details: { rev: 'r1', total: 120, confirmedRev: 'r1', confirmedTotal: 100 } }))).toBeNull();
  });
  it('販売は対象外（従来どおり）', () => {
    expect(counterPrintReadyRevision(signedNotConfirmed({ mode: 'SALE' }))).toBeNull();
    expect(counterPrintReadyRevision(null)).toBeNull();
  });
});

describe('保存済み伝票の回执（読み込み直した PC）も同じ時機で判定する（Codex #1854 P2）', () => {
  // 受付を受け取って伝票に結んだ後は details-receipt が判定の入力（mode を持たない・id/status/details/…）
  const receipt = (over: Partial<CounterDetailsReceipt> = {}): CounterDetailsReceipt => ({
    slipId: 77, id: 'S', status: 'IN_PROGRESS', details: { rev: 'r1', total: 100 },
    signedAt: '2026-11-24T10:00:00', printTrigger: 'SIGNED', ...over,
  });
  it('🔴 署名後の档: 回执に署名の時刻と档があれば、確認の前でもその版', () => {
    expect(counterPrintReadyRevision(receipt())).toBe('r1');
  });
  it('旧い後端の回执（署名の時刻・档が無い）は従来どおり確認を待つ', () => {
    expect(counterPrintReadyRevision(receipt({ signedAt: undefined, printTrigger: undefined }))).toBeNull();
    expect(counterPrintReadyRevision(receipt({ printTrigger: undefined }))).toBeNull();
  });
});

describe('自動印刷（代理の PC）も同じ時機で紙を出す', () => {
  const candidate = (session: CounterSession): AutoPrintCandidate => ({
    tabId: 'tab-A', activeTabId: 'tab-A', isActive: true, enabled: true, savedSlipId: 77, revision: 'r1',
    busy: false, alreadyPrinted: false, session: { ...session, slipId: 77, collectedAt: '2026-11-24T10:00:05' },
  });
  it('🔴 署名後の档: 確認の前でも刷る', () => {
    expect(autoPrintIdentity(candidate(signedNotConfirmed()))).not.toBeNull();
  });
  it('確認後の档: 確認の前は刷らない／確認したら刷る', () => {
    expect(autoPrintIdentity(candidate(signedNotConfirmed({ printTrigger: 'CONFIRMED' })))).toBeNull();
    expect(autoPrintIdentity(candidate(confirmed({ printTrigger: 'CONFIRMED' })))).not.toBeNull();
  });
  it('送った後に画面の明細を直した（版が違う）なら刷らない', () => {
    expect(autoPrintIdentity({ ...candidate(signedNotConfirmed()), revision: 'edited' })).toBeNull();
  });
});

describe('未保存の便の準備（保存→刷る）も同じ時機で始める', () => {
  const input = (session: CounterSession): CounterAutoPrintPreparationInput => ({
    slipType: 'PURCHASE', tabId: 'tab-A', activeTabId: 'tab-A', isActive: true, enabled: true, activeSessionId: 'S', customerId: null,
    plateNo: '', savedSlipId: null, isDirty: true, revision: 'r1', busy: false, alreadyPrinted: false, session,
  });
  it('🔴 署名後の档: まだ確認中（IN_PROGRESS）でも準備する', () => {
    expect(counterAutoPrintPreparationIdentity(input(signedNotConfirmed()))).toBe(JSON.stringify(['S', 'r1']));
  });
  it('確認後の档: 確認が済むまで準備しない', () => {
    expect(counterAutoPrintPreparationIdentity(input(signedNotConfirmed({ printTrigger: 'CONFIRMED' })))).toBeNull();
  });
  it('署名がまだなら、どの档でも準備しない', () => {
    expect(counterAutoPrintPreparationIdentity(input(signedNotConfirmed({ signedAt: undefined })))).toBeNull();
  });
});

describe('青い「印刷してください」の合図', () => {
  const base = { slipType: 'PURCHASE', currentRevision: 'r1', printed: false, managementOnly: false, autoPrint: false, waitedFor: null };
  it('🔴 署名後の档: 確認の前でも合図を出し、字は「署名しました」', () => {
    expect(printCue({ ...base, session: signedNotConfirmed() })).toEqual({ kind: 'waiting', key: 'S:r1', auto: false, beforeConfirm: true });
    expect(printCue({ ...base, session: signedNotConfirmed(), autoPrint: true })).toMatchObject({ auto: true, beforeConfirm: true });
  });
  it('確認した後は従来の字（beforeConfirm を付けない）', () => {
    expect(printCue({ ...base, session: confirmed() })).toEqual({ kind: 'waiting', key: 'S:r1', auto: false });
  });
  it('確認後の档: 確認の前は何も出さない（従来どおり）', () => {
    expect(printCue({ ...base, session: signedNotConfirmed({ printTrigger: 'CONFIRMED' }) }).kind).toBe('none');
  });
  it('字の鍵: 確認前は「署名しました」、確認後は「確認・署名しました」', () => {
    expect(printCueWaitingKey(false, true)).toBe('slip.printCue.waitingSigned');
    expect(printCueWaitingKey(true, true)).toBe('slip.printCue.waitingSignedAuto');
    expect(printCueWaitingKey(false, false)).toBe('slip.printCue.waiting');
    expect(printCueWaitingKey(true, false)).toBe('slip.printCue.waitingAuto');
    expect(t('slip.printCue.waitingSigned')).not.toContain('確認');
  });
  it('提示行（右栏）も同じ字を出す', () => {
    const hint = { locked: false, printLoading: false, printCueKind: 'waiting', printCueAuto: false, soundLocked: false,
      forcedNotice: null, forcePrintNeedsInput: false, fieldReturnedKey: null } as const;
    expect(railOverrideHint({ ...hint, printCueBeforeConfirm: true }, t)?.text).toBe(t('slip.printCue.waitingSigned'));
    expect(railOverrideHint(hint, t)?.text).toBe(t('slip.printCue.waiting'));
  });
});

describe('法人の確認済み申告も同じ時機で受け取る（大王「法人也一起改」）', () => {
  const tab = { id: 'tab-A', customerId: 9 } as SlipTabState;
  const corp = { partyKind: 'CORPORATE' as const, partyProfileConfirmed: true, customerId: 9 };
  it('🔴 署名後の档: 署名した時点で受け取る（受け取らないと署名の無い紙になる）', () => {
    expect(counterAutoCollect(signedNotConfirmed(corp), tab)).toBe('COLLECT');
  });
  it('確認後の档: 従来どおり明細確認の完了まで待つ', () => {
    expect(counterAutoCollect(signedNotConfirmed({ ...corp, printTrigger: 'CONFIRMED' }), tab)).toBe('NONE');
    expect(counterAutoCollect(signedNotConfirmed({ ...corp, printTrigger: undefined }), tab)).toBe('NONE');
  });
});

describe('受付端末の画面の「刷るタイミング」の小道具', () => {
  it('推奨（署名したら）を先に並べる', () => {
    expect(COUNTER_PRINT_TRIGGERS).toEqual(['SIGNED', 'CONFIRMED']);
  });
  it('時刻は分まで（後端の JST をそのまま）・無ければ —', () => {
    expect(formatCounterPrintTriggerTime('2026-11-24T12:34:56.789')).toBe('2026-11-24 12:34');
    expect(formatCounterPrintTriggerTime(null)).toBe('—');
  });
  it('今と同じ・読み込み前・保存中は送らない', () => {
    expect(counterPrintTriggerToSend('SIGNED', 'CONFIRMED', false)).toBe('CONFIRMED');
    expect(counterPrintTriggerToSend('SIGNED', 'SIGNED', false)).toBeNull();
    expect(counterPrintTriggerToSend(null, 'CONFIRMED', false)).toBeNull();
    expect(counterPrintTriggerToSend('SIGNED', 'CONFIRMED', true)).toBeNull();
  });
});
