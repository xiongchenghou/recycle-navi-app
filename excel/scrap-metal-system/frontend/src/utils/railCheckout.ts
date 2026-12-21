/**
 * 新しい配置（裁定 287〔仮番〕・右栏 416px）の右栏の結算区（大王 2026-11-19 問答卡 Q1「方案一，照这版做（推荐）」・
 * D 稿 9iSXHsUDSgJD2oqnoauFCe）。何を出すかの判断を全部ここに置く（JSX に条件を書かない・並行窓口の作法 ⑦）。
 *
 * <p>🔴 骨格は 5 段で<b>どの状態でも同じ高さ・同じ位置</b>（裁定 111）: 状態行 → 金額卡 → 提示行 → 主釦 → 工具排（回頭路行は 2026-11-25 に撤去）。
 * 状態で変わるのは字と色だけ。段を足したり消したりしない —— 「無い」ときも段は残し、中を「なし」「—」や空の席にする。</p>
 *
 * <p>数は呼ぶ側が既に出した値（payBreakdown・handOverBox・伝票の合計と税）をそのまま使い、<b>ここで別に計算しない</b>。
 * 買取の大きな数は「お渡しする現金」の 1 つだけ（裁定 182 不変）・販売の主役は伝票合計（裁定 152 不変）。</p>
 *
 * <p>旧い配置（底部の通栏）はこのモジュールを使わない —— 触らない。</p>
 */
import type { TranslateParams, TranslationKey } from '../i18n';
import type { HandOverBox, PayBreakdown } from './slipCashAdjustments';
import { cashPrepLabelKey, type CashPrep } from './counterCashPrep';
import { isLockedVisualState, type LockedToolbarActions, type TabVisualState } from './slipTabState';
import { printCueWaitingKey } from './printCue';
import type { SlipExit } from './slipExit';
import { scaleMarkValid, TRUCK_MIN_KG, type TruckRow } from './scaleTruckEntry';

type T = (key: TranslationKey, params?: TranslateParams) => string;

const yen = (n: number) => (n < 0 ? `¥-${Math.abs(n).toLocaleString('ja-JP')}` : `¥${n.toLocaleString('ja-JP')}`);

const METHOD_KEYS: Record<string, TranslationKey> = {
  CASH: 'slip.payment.cash', MONTHLY: 'slip.payment.monthly', TRANSFER: 'slip.payment.transfer', PAY_LATER: 'slip.payment.payLater',
};

/** 支払方法の呼び名（未指定は現金・POST /slips の既定と同じ）。知らない値はそのまま出す */
export function railPaymentLabel(method: string | null | undefined, t: T): string {
  const m = method || 'CASH';
  return METHOD_KEYS[m] ? t(METHOD_KEYS[m]) : m;
}

export type RailStatusTone = 'edit' | 'ready' | 'saved' | 'todo' | 'done' | 'void';
export type RailMoneyTone = 'empty' | 'pay' | 'collect' | 'none' | 'sale' | 'done' | 'void' | 'over';
export type RailMainAction = 'execute' | 'ledger' | 'payLater' | 'saleRecord' | 'exit';
/** 大きな数の字の大きさ（px）。≤6 字／7／8／≥9 字で 72／62／56／50。卡の高さは変えない */
export type RailDigitTier = 72 | 62 | 56 | 50;

export interface RailMoneyRow {
  /** 行の名前（4 行とも常に在る） */
  label: string;
  value: string;
  /** 「同額」——大きな数と同じ額のとき、2 つの金に見せない */
  same?: boolean;
  /** 扣税の前の額（取消線・画面だけ） */
  struck?: string;
  /** 差し引き（印紙・ゴミ）を赤で出すか */
  minus?: boolean;
  /** 販売の消費税行: 税率の切替（編集中だけ押せる） */
  rateToggle?: { rate: number; next: number; enabled: boolean };
  /** 試験と査読の目印（既存の data-testid を引き継ぐ行だけ） */
  testId?: string;
}

export interface RailMoney {
  tone: RailMoneyTone;
  label: string;
  /** 客が署名に入った合図。見出しの字だけ替わる（`counterCashPrep`） */
  prep?: CashPrep | null;
  /** 見出しの右の小札（無ければ null） */
  em: string | null;
  /** 大きな数（字）。現金なし・上限超過のときは big=null で bigText を出す */
  big: string | null;
  bigText: string | null;
  bigSub: string | null;
  tier: RailDigitTier;
  rows: [RailMoneyRow, RailMoneyRow, RailMoneyRow, RailMoneyRow];
}

export interface RailCheckoutView {
  kind: 'buy' | 'sale';
  status: { tone: RailStatusTone; label: string };
  payLabel: string;
  money: RailMoney;
  hint: { tone: 'plain' | 'blue' | 'ok' | 'orange' | 'mut'; text: string };
  main: { action: RailMainAction; label: string; ghost: boolean };
  /** 工具排: 編集中（保存・外場・第 2 回待ち・仮計量票）／ロック後（印刷・Mail・Slack・LINE・本人確認書）／作廃の説明 */
  tools: 'edit' | 'locked' | 'voidNote';
  /** 状態行の右端（大王 2026-11-25「放状态行最右边」）: ロック後＝編集に戻す・編集中に印刷が止められた＝署名なしで強制印刷 */
  action: 'editReturn' | 'force' | null;
  /** 「この取引を取消」を「更多 ▾」の一番下に出すか（記入済の買取だけ・右栏には出さない） */
  menuVoid: boolean;
}

export interface RailCheckoutInput {
  visualState: TabVisualState;
  isSale: boolean;
  paymentMethod: string | null | undefined;
  totalAmount: number;
  taxAmount: number;
  taxRate: number;
  /** 印紙を判定した額（続き伝票は束の合計） */
  bundleTotal: number | null;
  breakdown: PayBreakdown | null;
  box: HandOverBox;
  /** 客が署名に入った合図（`counterCashPrep`・無ければ今までどおり） */
  prep?: CashPrep | null;
  /** 扣税の前の額（無ければ null） */
  beforeDeduction: number | null;
  amountOverflow: boolean;
  /** getLockedToolbarActions(tab) の結果 */
  locked: LockedToolbarActions;
  exit: SlipExit;
  /** 編集中の主釦の字（実行オプションの選び方で変わる・SlipForm が持つ） */
  executeLabel: string;
  /** 編集中に「署名なしで強制印刷」を状態行の右端へ出すか */
  offerForcePrint: boolean;
  /** 状態の提示より先に出す一言（印刷の合図・強制印刷の記録・外場から戻った 等）。無ければ null */
  overrideHint: { tone: 'plain' | 'blue' | 'ok' | 'orange' | 'mut'; text: string } | null;
  /** 編集中・保存できないときの理由（提示行に出す） */
  saveDisabledReason: string | null;
  /** 編集中の提示（実行オプションの要約） */
  executeSummary: string | null;
}

/** 大きな数の字の段（字数は ¥・桁区切り・負号を含めて数える。D 稿の実測: ¥54,800 は 72px で卡を 6px はみ出す） */
export function railDigitTier(text: string | null): RailDigitTier {
  const n = text ? [...text].length : 0;
  if (n <= 6) return 72;
  if (n === 7) return 62;
  if (n === 8) return 56;
  return 50;
}

function statusOf(s: TabVisualState, isSale: boolean, payLater: boolean, t: T): { tone: RailStatusTone; label: string } {
  switch (s) {
    case 'empty':
    case 'partial': return { tone: 'edit', label: t('slip.rail.status.inputting') };
    case 'drafted': return { tone: 'edit', label: t('slip.rail.status.drafted') };
    case 'ready': return { tone: 'ready', label: t('slip.rail.status.ready') };
    case 'modified': return { tone: 'ready', label: t('slip.rail.status.modified') };
    case 'saved': return { tone: 'saved', label: t('slip.rail.status.saved') };
    case 'printed':
      if (isSale) return { tone: 'todo', label: t('slip.rail.status.salePrinted') };
      return { tone: 'todo', label: t(payLater ? 'slip.rail.status.printedPayLater' : 'slip.rail.status.printed') };
    case 'confirmed': return { tone: 'done', label: t('slip.rail.status.confirmed') };
    case 'saleUnconfirmed': return { tone: 'todo', label: t('slip.rail.status.saleTodo') };
    case 'saleConfirmed': return { tone: 'done', label: t('slip.rail.status.saleDone') };
    case 'void': return { tone: 'void', label: t('slip.rail.status.void') };
  }
}

function deductText(b: PayBreakdown | null, bundled: boolean, t: T): string | null {
  if (!b) return null;
  const parts: string[] = [];
  if (b.stamp != null) parts.push(t('slip.totalBreakdown.stamp', { amount: yen(b.stamp) }) + (bundled ? t('slip.rail.money.bundleOnce') : ''));
  if (b.gomi != null) parts.push(t('slip.totalBreakdown.gomi', { amount: yen(b.gomi) }));
  return parts.length ? parts.join(t('slip.totalBreakdown.sep')) : null;
}

function moneyOf(i: RailCheckoutInput, t: T): RailMoney {
  const s = i.visualState;
  const dash = '—';
  const exTax = yen(i.totalAmount - i.taxAmount);
  const tax = yen(i.taxAmount);
  const locked = isLockedVisualState(s);
  const empty = !locked && (s === 'empty' || s === 'partial') && i.totalAmount === 0;
  const struck = i.beforeDeduction != null && i.beforeDeduction !== i.totalAmount ? yen(i.beforeDeduction) : undefined;

  if (i.isSale) {
    const rows: RailMoney['rows'] = [
      { label: t('slip.footer.saleSubtotal'), value: empty ? dash : exTax },
      {
        label: t('slip.footer.taxWithRate', { rate: i.taxRate }), value: empty ? dash : tax,
        rateToggle: { rate: i.taxRate, next: i.taxRate === 10 ? 8 : 10, enabled: !locked },
      },
      { label: t('slip.rail.money.receive'), value: railPaymentLabel(i.paymentMethod, t) },
      { label: t('slip.rail.money.deduct'), value: t('slip.rail.money.none'), struck },
    ];
    if (i.amountOverflow && s !== 'void') {
      return { tone: 'over', label: t('slip.rail.money.saleLabel'), em: null, big: null, bigText: t('slip.footer.amountOverflow'),
        bigSub: t('slip.footer.amountOverflowHint'), tier: 50, rows: dashRows(rows) };
    }
    const big = yen(i.totalAmount);
    const tone: RailMoneyTone = s === 'void' ? 'void' : s === 'saleConfirmed' ? 'done' : empty ? 'empty' : 'sale';
    const em = s === 'void' ? t('slip.rail.money.emVoid') : s === 'saleConfirmed' ? t('slip.rail.status.saleDone')
      : s === 'saleUnconfirmed' ? t('slip.rail.money.emSaleTodo') : null;
    return { tone, label: t(s === 'void' ? 'slip.rail.money.voidLabel' : 'slip.rail.money.saleLabel'), em, big, bigText: null, bigSub: null,
      tier: railDigitTier(big), rows };
  }

  // 買取
  const bundled = i.bundleTotal != null && i.bundleTotal !== i.totalAmount;
  const box = i.box;
  const bigAmount = box.kind === 'none' ? null : box.amount;
  const sayRow: RailMoneyRow = bundled
    ? { label: t('slip.totalBreakdown.sayLabelTiny'), value: t('slip.rail.money.bundleSay', { slip: yen(i.totalAmount), bundle: yen(i.bundleTotal as number) }), testId: 'slip-total-big' }
    : { label: t('slip.totalBreakdown.sayLabelShort'), value: yen(i.totalAmount), same: bigAmount === i.totalAmount && box.kind === 'give', struck, testId: 'slip-total-big' };
  const deduct = deductText(i.breakdown, bundled, t);
  const rows: RailMoney['rows'] = [
    sayRow,
    { label: t('slip.rail.money.deduct'), value: deduct ?? t('slip.rail.money.none'), minus: deduct != null, testId: 'slip-pay-breakdown' },
    { label: t('slip.footer.purchaseSubtotal'), value: exTax },
    { label: t('slip.footer.taxIncluded10'), value: tax },
  ];
  if (empty) {
    return { tone: 'empty', label: t('slip.totalBreakdown.giveLabel'), em: null, big: yen(0), bigText: null, bigSub: null, tier: 72, rows: dashRows(rows) };
  }
  if (i.amountOverflow && s !== 'void') {
    return { tone: 'over', label: t('slip.totalBreakdown.giveLabel'), em: null, big: null, bigText: t('slip.footer.amountOverflow'),
      bigSub: t('slip.footer.amountOverflowHint'), tier: 50, rows: dashRows(rows) };
  }
  const methodLabel = railPaymentLabel(i.paymentMethod, t);
  const done = s === 'confirmed';
  const label = s === 'void' ? t('slip.rail.money.voidLabel')
    : box.kind === 'none' ? t('slip.totalBreakdown.noCash', { method: methodLabel })
      : box.kind === 'collect' ? t(done ? 'slip.rail.money.collected' : 'slip.totalBreakdown.collectLabel')
        : done ? t('slip.rail.money.gave')
          : i.prep ? t(cashPrepLabelKey(i.prep, bundled))
            : bundled ? t('slip.totalBreakdown.giveBundleLabel') : t('slip.totalBreakdown.giveLabel');
  const deductEm = i.breakdown
    ? (i.breakdown.stamp != null && i.breakdown.gomi != null ? 'slip.rail.money.emStampGomi'
      : i.breakdown.stamp != null ? 'slip.rail.money.emStamp' : 'slip.rail.money.emGomi') as TranslationKey
    : null;
  const em = s === 'void' ? t('slip.rail.money.emVoid')
    : done ? t('slip.rail.status.confirmed')
      : s === 'printed' ? t(box.kind === 'none' ? 'slip.rail.money.emNotYetNoCash' : 'slip.rail.money.emNotYet')
        : box.kind === 'none' ? null
          : deductEm ? t(deductEm) : t('slip.totalBreakdown.noDeduction');
  const tone: RailMoneyTone = s === 'void' ? 'void' : done ? 'done'
    : box.kind === 'none' ? 'none' : box.kind === 'collect' ? 'collect' : 'pay';
  const big = bigAmount == null ? null : yen(bigAmount);
  return {
    tone, label, prep: tone === 'pay' ? i.prep ?? null : null, em, big, bigText: big == null ? t('slip.rail.money.noCash') : null, bigSub: null,
    tier: big == null ? 72 : railDigitTier(big), rows,
  };
}

function dashRows(rows: RailMoney['rows']): RailMoney['rows'] {
  return rows.map(r => ({ label: r.label, value: '—', testId: r.testId })) as unknown as RailMoney['rows'];
}

function stateHint(i: RailCheckoutInput, m: RailMoney, t: T): RailCheckoutView['hint'] {
  const s = i.visualState;
  const exitTab = i.exit.kind === 'switch';
  switch (s) {
    case 'empty':
    case 'partial':
    case 'drafted':
      return { tone: 'mut', text: i.saveDisabledReason ?? t('slip.rail.hint.partial') };
    case 'ready':
    case 'modified':
    case 'saved':
      if (i.saveDisabledReason) return { tone: 'mut', text: i.saveDisabledReason };
      return { tone: 'blue', text: i.executeSummary ?? '' };
    case 'printed': {
      if (i.isSale) return { tone: 'plain', text: '' };
      if (i.locked.primary === 'payLater') return { tone: 'plain', text: t('slip.rail.hint.payLater') };
      if (i.box.kind === 'none') return { tone: 'plain', text: t('slip.rail.hint.printedNoCash', { method: railPaymentLabel(i.paymentMethod, t) }) };
      const amount = m.big ?? '';
      return { tone: 'plain', text: t(i.box.kind === 'collect' ? 'slip.rail.hint.printedCollect' : 'slip.rail.hint.printedGive', { amount }) };
    }
    case 'saleUnconfirmed': return { tone: 'plain', text: t('slip.rail.hint.saleTodo') };
    case 'confirmed':
    case 'saleConfirmed':
      return { tone: 'ok', text: t(exitTab ? 'slip.rail.hint.doneTab' : 'slip.rail.hint.done') };
    case 'void': return { tone: 'mut', text: t('slip.rail.hint.void') };
  }
}

function mainOf(i: RailCheckoutInput, t: T): RailCheckoutView['main'] {
  const s = i.visualState;
  if (!isLockedVisualState(s)) return { action: 'execute', label: i.executeLabel, ghost: false };
  if (s !== 'void') {
    switch (i.locked.primary) {
      case 'payment': return { action: 'ledger', label: t('slip.action.paymentConfirm'), ghost: false };
      case 'payLater': return { action: 'payLater', label: t('payLater.modal.pay'), ghost: false };
      case 'saleRecord': return { action: 'saleRecord', label: t('slip.action.saleRecord'), ghost: false };
      default: break;
    }
  }
  return { action: 'exit', label: i.exit.label, ghost: s === 'void' };
}

export function resolveRailCheckout(i: RailCheckoutInput, t: T): RailCheckoutView {
  const s = i.visualState;
  const locked = isLockedVisualState(s);
  const money = moneyOf(i, t);
  return {
    kind: i.isSale ? 'sale' : 'buy',
    status: statusOf(s, i.isSale, i.locked.primary === 'payLater', t),
    payLabel: railPaymentLabel(i.paymentMethod, t),
    money,
    hint: i.overrideHint ?? stateHint(i, money, t),
    main: mainOf(i, t),
    tools: s === 'void' ? 'voidNote' : locked ? 'locked' : 'edit',
    action: locked ? (i.locked.editReturn ? 'editReturn' : null) : (i.offerForcePrint ? 'force' : null),
    menuVoid: locked && i.locked.voidTransaction,
  };
}

export type RailHint = RailCheckoutView['hint'];

/** 提示行へ状態の字より先に出す一言の材料（どれも SlipForm が既に持っている値・ここで新しく判断を作らない） */
export interface RailOverrideHintInput {
  locked: boolean;
  /** 受付を確認している間（印刷の準備） */
  printLoading: boolean;
  /** 印刷の合図（none／waiting／revoked／resigning／printedConfirmed） */
  printCueKind: string;
  printCueAuto: boolean;
  /** 署名後の档で客がまだ明細を確認していない（字を「署名しました」へ）。欠けていれば確認済みの字 */
  printCueBeforeConfirm?: boolean;
  soundLocked: boolean;
  /** 署名なしで強制印刷した記録（誰が何時） */
  forcedNotice: { time?: string | null; by?: string | null } | null;
  /** 強制印刷の釦が灰色のわけ（車番・顧客名が空） */
  forcePrintNeedsInput: boolean;
  /** 外場から戻した伝票で印刷を止めているわけ（字の鍵は SlipForm の今の式そのまま） */
  fieldReturnedKey: TranslationKey | null;
}

/**
 * 提示行の一言の順位（底部条の「実行の上の 1 行」と同じ物を 1 行に畳む）:
 * 受付の確認中 → 印刷の合図 → 強制印刷の記録（橙）→ 強制印刷に足りない物 → 外場から戻した → 無ければ null（状態の字）。
 * 印刷の合図は底部条と同じく、鎖定後は「確認しました」だけを言う。
 */
export function railOverrideHint(i: RailOverrideHintInput, t: T): RailHint | null {
  if (i.printLoading) return { tone: 'blue', text: t('slip.print.preparingReception') };
  if (!i.locked || i.printCueKind === 'printedConfirmed') {
    switch (i.printCueKind) {
      case 'waiting':
        return { tone: 'blue', text: t(printCueWaitingKey(i.printCueAuto, !!i.printCueBeforeConfirm))
          + (i.soundLocked ? ` ${t('slip.printCue.soundLocked')}` : '') };
      case 'revoked': return { tone: 'blue', text: t('slip.printCue.revoked') };
      case 'resigning': return { tone: 'blue', text: t('slip.printCue.resigning') };
      case 'printedConfirmed': return { tone: 'ok', text: t('slip.printCue.printedConfirmed') };
      default: break;
    }
  }
  if (i.forcedNotice) return { tone: 'orange', text: t('slip.forcePrint.done', { time: i.forcedNotice.time || '—', by: i.forcedNotice.by || '—' }) };
  if (i.forcePrintNeedsInput) return { tone: 'mut', text: t('slip.forcePrint.needsInput') };
  if (i.fieldReturnedKey) return { tone: 'orange', text: t(i.fieldReturnedKey) };
  return null;
}

/* ───────────── 打印後の大秤の席（大王 Q2「甲：同位置换计量表（推荐）」） ───────────── */

/* ───────────── 取数が終わったら大秤の格は退く（大王 11-19 問答卡 4 問とも推荐・草稿 GnW6bruyEpkyr8JxHP5dHE） ───────────── */

/**
 * 右栏の大秤の格（296px）に何を出すか。
 * - `live`   … 実時の大秤（今のまま）
 * - `rest`   … 取数が終わった・まだ直せる: 浅灰の「この伝票の計量」＋「もう一度量る ⇧F9」。秤の読み値は出さない（小さな灰の点だけ）
 * - `locked` … 印刷済・記入済・売鉄・作廃: 白地の「この伝票の計量」（甲）。叫び戻しは無い
 */
export type ScaleCardPhase = 'live' | 'rest' | 'locked';

export interface ScaleCardPhaseInput {
  visualState: TabVisualState;
  /** 明細を iPad へ送ってあり、画面の明細がそれと同じ（直したら外れる）。受付が取消・期限切れなら false */
  detailsOnIpad: boolean;
  /** 「印刷できましたか」を聞いている */
  printConfirmOpen: boolean;
  /** 保存済み（伝票番号が在る）で、保存後に何も直していない */
  savedClean: boolean;
  /** 光標が総重量・皮重の格に在る（大秤の格の中を押している間も含む） */
  weightFocus: boolean;
  /** 操作員が大秤を呼び戻した（もう一度量る・⇧F9・F8・印刷しないで閉じた・印刷に失敗・受付が外れた）。次に取数が終わるまで効く */
  woken: boolean;
  /**
   * ② 小秤の単（最後に重さのある行が手打ちで 700kg 未満・`scaleTruckEntry.truckSmallSlipKey`・大王 2026-12-05 D 稿 7BtAJkyZ）。
   * 呼び戻すまで退く。重量の格を押しても戻らない（小秤の重さを打つたびに大秤が起きていた）
   */
  smallQuiet?: boolean;
}

/**
 * 取数が終わった＝① 明細を iPad へ送ってから（客の確認・署名・「印刷できましたか」の間も）
 * ② または保存して直しておらず、光標が重量の格に無いとき。鎖定した伝票はいつも `locked`（叫び戻せない）。
 */
export function scaleCardPhase(i: ScaleCardPhaseInput): ScaleCardPhase {
  if (isLockedVisualState(i.visualState)) return 'locked';
  if (i.woken) return 'live';
  if (i.smallQuiet) return 'rest';
  if (i.weightFocus) return 'live';
  if (i.detailsOnIpad || i.printConfirmOpen || i.savedClean) return 'rest';
  return 'live';
}

/**
 * ② 灰の格の札と一行を「この伝票」「手入力 N 回・大秤は読んでいません」にするか（D 稿 7BtAJkyZ）。答えは手で打った重さの数、言わないなら null。
 * 退いた訳が小秤の単だけ（他の訳でも退くなら今までどおり）・印が 1 つも無い・まだ保存していない・700kg 以上の重さが無い伝票だけ
 * —— 「大秤は読んでいません」と言い切れる時だけ言う（開き直した伝票は印が戻らないことがある）
 */
export function scaleRestSmall(i: ScaleCardPhaseInput, rows: readonly Pick<RailWeighingRowInput, 'grossWeight' | 'emptyWeight' | 'scale'>[],
  saved: boolean): { typed: number } | null {
  if (saved || scaleCardPhase(i) !== 'rest' || scaleCardPhase({ ...i, smallQuiet: false }) !== 'live') return null;
  let typed = 0;
  for (const r of rows) {
    if (r.scale) return null;
    for (const v of [r.grossWeight, r.emptyWeight]) {
      if (!filled(v)) continue;
      if (num(v) >= TRUCK_MIN_KG) return null;
      typed += 1;
    }
  }
  return typed > 0 ? { typed } : null;
}

/** 取数が新しく終わった瞬間（送った・印刷を聞き始めた・保存した）。ここで呼び戻しを解き、格をまた退かせる */
export function scaleRestEntered(prev: Pick<ScaleCardPhaseInput, 'detailsOnIpad' | 'printConfirmOpen' | 'savedClean'>,
  next: Pick<ScaleCardPhaseInput, 'detailsOnIpad' | 'printConfirmOpen' | 'savedClean'>): boolean {
  return (!prev.detailsOnIpad && next.detailsOnIpad) || (!prev.printConfirmOpen && next.printConfirmOpen)
    || (!prev.savedClean && next.savedClean);
}

/** 端の判定に使う 3 つと「受付がまだこの伝票に繋がっているか」 */
export interface ScaleRestEdges extends Pick<ScaleCardPhaseInput, 'detailsOnIpad' | 'printConfirmOpen' | 'savedClean'> {
  ipadLinked: boolean;
}

/**
 * 呼び戻しの印の次の値。取数が新しく終わった → 解く（また退く）／iPad から戻ってきた（送った版が iPad に無くなったのに受付はまだ繋がっている
 * ＝客の「修正」・取消・開き直し）→ 立てる。受付ごと外れた（印刷が済んで離れた等）は「戻ってきた」に数えない。他は今のまま。
 * 不打印で閉じた・印刷に失敗したは、その処理が直接立てる。
 */
export function scaleWokenAfter(prev: ScaleRestEdges, next: ScaleRestEdges, woken: boolean): boolean {
  if (scaleRestEntered(prev, next)) return false;
  if (prev.detailsOnIpad && !next.detailsOnIpad && next.ipadLinked) return true;
  return woken;
}

/** 光標がどこへ入ったか。重量の格 → true／大秤の格の中（札の釦など）→ 今のまま／他の物 → false（押した瞬間に格が消えて押せなくなるのを防ぐ） */
export function weightFocusAfter(prev: boolean, landed: 'weight' | 'scaleCard' | 'other'): boolean {
  if (landed === 'weight') return true;
  if (landed === 'scaleCard') return prev;
  return false;
}

export interface RailWeighingRowInput {
  grossWeight?: string | null;
  emptyWeight?: string | null;
  dustDeduction?: string | null;
  weightDeduction?: string | null;
  netWeight?: string | null;
  productName?: string | null;
  /** 行の単位（kg 以外の行は総重量・皮重・引きに足さない） */
  unit: string;
  /** その行の総重量・皮重の出所（`railCellOrigin` で作る）。印が無い行は undefined */
  scale?: { gross?: RailCellOrigin; tare?: RailCellOrigin };
}

export interface RailWeighing {
  gross: number;
  tare: number;
  deduct: number;
  /** 正味は単位ごと（kg 以外が混ざる伝票もある） */
  net: { unit: string; quantity: number }[];
  lines: number;
  /** 大秤から何回・手で何回（印が 1 つも無い＝開き直した伝票では null：数えられないので出さない） */
  source: { scale: number; manual: number } | null;
}

const num = (v: string | null | undefined): number => {
  if (v == null || !String(v).trim()) return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const filled = (v: string | null | undefined): boolean => v != null && String(v).trim() !== '' && num(v) !== 0;

/**
 * 格の出所。'truck'＝大秤から読み入れた値（「大秤から N 回」に数える）／'other'＝印はあるが大秤の読み値ではない
 * （「上と同じ」の複写・小秤）→ 大秤にも手入力にも数えない／null＝印が無い・手で直して印が嘘になった＝手入力。
 * 🔴 印が在るだけで大秤と数えない（複写した旧い重さを取数と見せてしまう・#1757 Codex P2）
 */
export type RailCellOrigin = 'truck' | 'other';
export function railCellOrigin(row: TruckRow, field: 'gross' | 'tare'): RailCellOrigin | undefined {
  if (!scaleMarkValid(row, field)) return undefined;
  const mark = row.scaleMarks?.[field];
  return mark?.kind === 'scale' && mark.source === 'truck' ? 'truck' : 'other';
}

export function railWeighing(rows: readonly RailWeighingRowInput[]): RailWeighing {
  let gross = 0; let tare = 0; let deduct = 0; let lines = 0;
  let scale = 0; let manual = 0; let anyMark = false;
  const net = new Map<string, number>();
  for (const r of rows) {
    const used = (r.productName && r.productName.trim()) || filled(r.grossWeight) || filled(r.netWeight);
    if (!used) continue;
    lines += 1;
    if (r.unit === 'kg') {
      gross += num(r.grossWeight);
      tare += num(r.emptyWeight);
      deduct += num(r.dustDeduction) + num(r.weightDeduction);
    }
    if (filled(r.netWeight)) net.set(r.unit, (net.get(r.unit) ?? 0) + num(r.netWeight));
    if (r.scale) anyMark = true;
    for (const [field, value] of [['gross', r.grossWeight], ['tare', r.emptyWeight]] as const) {
      if (!filled(value)) continue;
      const origin = r.scale?.[field];
      if (origin === 'truck') scale += 1;
      else if (origin !== 'other') manual += 1;
    }
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    gross: round(gross), tare: round(tare), deduct: round(deduct),
    net: [...net.entries()].map(([unit, quantity]) => ({ unit, quantity: round(quantity) })),
    lines,
    source: anyMark ? { scale, manual } : null,
  };
}
