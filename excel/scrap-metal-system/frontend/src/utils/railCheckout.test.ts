import { describe, expect, it } from 'vitest';
import { translate, type TranslateParams, type TranslationKey } from '../i18n';
import {
  railCellOrigin, railDigitTier, railOverrideHint, railWeighing, scaleCardPhase, scaleRestEntered, scaleRestSmall, scaleWokenAfter, weightFocusAfter, resolveRailCheckout, type RailCheckoutInput,
} from './railCheckout';
import { LOCKED_VISUAL_STATES, type TabVisualState } from './slipTabState';

// 新しい配置の右栏の結算区（大王 2026-11-19 Q1「方案一，照这版做（推荐）」・Q2「甲：同位置换计量表（推荐）」）
const t = (key: TranslationKey, params?: TranslateParams) => translate('ja-JP', key, params);

const NO_LOCK = { primary: null, editReturn: false, voidTransaction: false } as const;

/** 買取・現金・5.5 万（印紙 −200 で 54,800 を渡す）—— D 稿の基本形 */
function buy(over: Partial<RailCheckoutInput> = {}): RailCheckoutInput {
  return {
    visualState: 'ready', isSale: false, paymentMethod: 'CASH', totalAmount: 55000, taxAmount: 5000, taxRate: 10,
    bundleTotal: 55000,
    breakdown: { bundleTotal: null, stamp: 200, gomi: null, result: { kind: 'cash', amount: 54800 } },
    box: { kind: 'give', amount: 54800, plain: false },
    beforeDeduction: null, amountOverflow: false, locked: NO_LOCK,
    exit: { kind: 'create', label: '新規伝票を作成' },
    executeLabel: '保存して印刷', offerForcePrint: false, overrideHint: null, saveDisabledReason: null,
    executeSummary: '実行: 保存・印刷',
    ...over,
  };
}

const ALL_STATES: TabVisualState[] = ['empty', 'partial', 'drafted', 'ready', 'saved', 'modified', 'printed', 'confirmed', 'saleUnconfirmed', 'saleConfirmed', 'void'];

describe('railDigitTier（字数で 72／62／56／50・卡の高さは変えない）', () => {
  it('¥ と桁区切りを含めた字数で段を決める', () => {
    expect(railDigitTier('¥1,065')).toBe(72);
    expect(railDigitTier('¥9,800')).toBe(72);
    expect(railDigitTier('¥54,800')).toBe(62);
    expect(railDigitTier('¥330,000')).toBe(56);
    expect(railDigitTier('¥1,286,400')).toBe(50);
    expect(railDigitTier(null)).toBe(72);
  });
});

describe('resolveRailCheckout: どの状態でも 6 段が揃う（111）', () => {
  it('全状態 × 買取/販売で、金額表は必ず 4 行・状態札・主釦の字が空でない', () => {
    for (const s of ALL_STATES) {
      for (const isSale of [false, true]) {
        const v = resolveRailCheckout(buy({ visualState: s, isSale }), t);
        expect(v.money.rows).toHaveLength(4);
        v.money.rows.forEach(r => { expect(r.label).not.toBe(''); expect(r.value).not.toBe(''); });
        expect(v.status.label).not.toBe('');
        expect(v.main.label).not.toBe('');
        expect(v.money.big != null || v.money.bigText != null).toBe(true);
      }
    }
  });

  it('工具排はロック前＝編集・ロック後＝送信系・作廃＝説明（ロックの判定は LOCKED_VISUAL_STATES の 1 か所）', () => {
    for (const s of ALL_STATES) {
      const v = resolveRailCheckout(buy({ visualState: s }), t);
      const expected = s === 'void' ? 'voidNote' : LOCKED_VISUAL_STATES.includes(s) ? 'locked' : 'edit';
      expect(v.tools, s).toBe(expected);
    }
  });
});

describe('買取の金額卡（182: 大きな数はお渡しする現金の 1 つだけ）', () => {
  it('印紙あり: 大きな数＝54,800・告げる額は表の 1 行目・差し引きに印紙・緑', () => {
    const v = resolveRailCheckout(buy(), t);
    expect(v.money.tone).toBe('pay');
    expect(v.money.big).toBe('¥54,800');
    expect(v.money.tier).toBe(62);
    expect(v.money.label).toBe('お渡しする現金');
    expect(v.money.em).toBe('印紙を引いた額');
    expect(v.money.rows[0]).toMatchObject({ label: '告げる額（伝票合計）', value: '¥55,000', same: false });
    expect(v.money.rows[1]).toMatchObject({ label: '差し引き', value: '印紙税 −¥200', minus: true });
    expect(v.money.rows[2]).toMatchObject({ label: '税抜金額', value: '¥50,000' });
    expect(v.money.rows[3].value).toBe('¥5,000');
  });

  it('差し引きなし: 告げる額に「同額」・差し引きは「なし」（行は消さない）', () => {
    const v = resolveRailCheckout(buy({
      totalAmount: 1065, taxAmount: 97, bundleTotal: 1065, breakdown: null, box: { kind: 'give', amount: 1065, plain: true },
    }), t);
    expect(v.money.big).toBe('¥1,065');
    expect(v.money.tier).toBe(72);
    expect(v.money.em).toBe('差し引きなし');
    expect(v.money.rows[0].same).toBe(true);
    expect(v.money.rows[1]).toMatchObject({ value: 'なし', minus: false });
  });

  it('印紙とゴミ: 両方を並べる・見出しの小札も両方', () => {
    const v = resolveRailCheckout(buy({
      breakdown: { bundleTotal: null, stamp: 200, gomi: 500, result: { kind: 'cash', amount: 54300 } },
      box: { kind: 'give', amount: 54300, plain: false },
    }), t);
    expect(v.money.rows[1].value).toBe('印紙税 −¥200・ゴミ −¥500');
    expect(v.money.em).toBe('印紙・ゴミを引いた額');
  });

  it('ゴミが上回る: 赤・お客様から いただく', () => {
    const v = resolveRailCheckout(buy({
      totalAmount: 1800, taxAmount: 163, bundleTotal: 1800,
      breakdown: { bundleTotal: null, stamp: null, gomi: 5000, result: { kind: 'collect', amount: 3200 } },
      box: { kind: 'collect', amount: 3200 },
    }), t);
    expect(v.money.tone).toBe('collect');
    expect(v.money.big).toBe('¥3,200');
    expect(v.money.label).toBe('お客様から いただく現金');
    expect(v.money.em).toBe('ゴミを引いた額');
  });

  it('月結: 灰・大きな数の席は「現金なし」・告げる額は表に残る', () => {
    const v = resolveRailCheckout(buy({
      paymentMethod: 'MONTHLY', totalAmount: 126500, taxAmount: 11500, bundleTotal: 126500, breakdown: null, box: { kind: 'none' },
    }), t);
    expect(v.money.tone).toBe('none');
    expect(v.money.big).toBeNull();
    expect(v.money.bigText).toBe('現金なし');
    expect(v.money.label).toBe('現金の受け渡しなし（月結）');
    expect(v.money.rows[0]).toMatchObject({ value: '¥126,500', same: false });
    expect(v.payLabel).toBe('月結');
  });

  it('続き伝票の束: 束の合計で渡す・告げる額は 2 つ・印紙は束で 1 回', () => {
    const v = resolveRailCheckout(buy({
      totalAmount: 40000, taxAmount: 3636, bundleTotal: 80000,
      breakdown: { bundleTotal: 80000, stamp: 200, gomi: null, result: { kind: 'cash', amount: 79800 } },
      box: { kind: 'give', amount: 79800, plain: false },
    }), t);
    expect(v.money.label).toBe('お渡しする現金（束の合計）');
    expect(v.money.rows[0].value).toBe('この伝票 ¥40,000 ／ 束 ¥80,000');
    expect(v.money.rows[1].value).toBe('印紙税 −¥200（束で 1 回）');
  });

  it('扣税: 引く前の額は告げる額の行に取消線で（差し引きの行には足さない）', () => {
    const v = resolveRailCheckout(buy({ totalAmount: 28100, taxAmount: 2555, bundleTotal: 28100, beforeDeduction: 28500, breakdown: null,
      box: { kind: 'give', amount: 28100, plain: true } }), t);
    expect(v.money.rows[0]).toMatchObject({ value: '¥28,100', struck: '¥28,500' });
    expect(v.money.rows[1].value).toBe('なし');
  });

  it('上限超過: 大きな数の代わりに赤い字・表は「—」', () => {
    const v = resolveRailCheckout(buy({ amountOverflow: true }), t);
    expect(v.money.tone).toBe('over');
    expect(v.money.big).toBeNull();
    expect(v.money.bigText).toBe('金額上限超過（10億円以上）');
    v.money.rows.forEach(r => expect(r.value).toBe('—'));
  });

  it('入力中で 0 円: 薄い ¥0・表は「—」・主釦は保存して印刷のまま', () => {
    const v = resolveRailCheckout(buy({ visualState: 'partial', totalAmount: 0, taxAmount: 0, bundleTotal: 0, breakdown: null,
      box: { kind: 'give', amount: 0, plain: true }, saveDisabledReason: null }), t);
    expect(v.money.tone).toBe('empty');
    expect(v.money.big).toBe('¥0');
    v.money.rows.forEach(r => expect(r.value).toBe('—'));
    expect(v.hint.text).toBe('品目と単価を入れると保存できます');
    expect(v.main).toMatchObject({ action: 'execute', label: '保存して印刷' });
  });
});

describe('状態ごとの字と主釦（D 稿 ②）', () => {
  it('保存できる: 青の札・提示は実行オプションの要約・状態行の右端は空', () => {
    const v = resolveRailCheckout(buy(), t);
    expect(v.status).toEqual({ tone: 'ready', label: '保存できます' });
    expect(v.hint).toEqual({ tone: 'blue', text: '実行: 保存・印刷' });
    expect(v).toMatchObject({ action: null, menuVoid: false });
  });

  it('保存できない理由があれば提示行に出す', () => {
    const v = resolveRailCheckout(buy({ saveDisabledReason: '品目がまだです' }), t);
    expect(v.hint).toEqual({ tone: 'mut', text: '品目がまだです' });
  });

  it('署名なしの強制印刷が出せるときだけ状態行の右端に出す（印刷済は編集に戻すが先）', () => {
    expect(resolveRailCheckout(buy({ offerForcePrint: true }), t).action).toBe('force');
    expect(resolveRailCheckout(buy({ offerForcePrint: true, visualState: 'printed', locked: { primary: 'payment', editReturn: true, voidTransaction: false } }), t).action).toBe('editReturn');
  });

  it('先に言うべき一言（印刷の合図・強制印刷の記録）は状態の提示より先', () => {
    const v = resolveRailCheckout(buy({ visualState: 'saved', overrideHint: { tone: 'orange', text: '⚠ 署名なしで強制印刷' } }), t);
    expect(v.hint).toEqual({ tone: 'orange', text: '⚠ 署名なしで強制印刷' });
  });

  it('印刷済・現金: 主釦＝出納帳へ記入・状態行の右端に編集に戻す・提示は渡す額', () => {
    const v = resolveRailCheckout(buy({ visualState: 'printed', locked: { primary: 'payment', editReturn: true, voidTransaction: false } }), t);
    expect(v.status).toEqual({ tone: 'todo', label: '印刷済 · 記入がまだ' });
    expect(v.main).toEqual({ action: 'ledger', label: '出納帳へ記入', ghost: false });
    expect(v.money.em).toBe('まだ記入していません');
    expect(v.hint.text).toBe('¥54,800 を渡したら 出納帳へ記入');
    expect(v).toMatchObject({ action: 'editReturn', menuVoid: false });
  });

  it('印刷済・月結: 提示は「現金は渡しません」', () => {
    const v = resolveRailCheckout(buy({ visualState: 'printed', paymentMethod: 'MONTHLY', breakdown: null, box: { kind: 'none' },
      locked: { primary: 'payment', editReturn: true, voidTransaction: false } }), t);
    expect(v.hint.text).toBe('現金は渡しません · 出納帳へ記入で月結に載ります');
  });

  it('印刷済・後日払い: 主釦＝支払う', () => {
    const v = resolveRailCheckout(buy({ visualState: 'printed', paymentMethod: 'PAY_LATER',
      locked: { primary: 'payLater', editReturn: true, voidTransaction: false } }), t);
    expect(v.main.action).toBe('payLater');
    expect(v.main.label).toBe('支払う（今日の出納帳へ記入）');
    expect(v.status.label).toBe('印刷済 · 支払いはまだ');
    expect(v.hint.text).toBe('お客様が取りに来たら「支払う」');
  });

  it('記入済: 白・「✓ 記入済」・主釦は次へ（空きタブがあれば空きタブ）・取消は「更多 ▾」・状態行の右端は空', () => {
    const locked = { primary: null, editReturn: false, voidTransaction: true } as const;
    const v = resolveRailCheckout(buy({ visualState: 'confirmed', locked }), t);
    expect(v.money.tone).toBe('done');
    expect(v.money.label).toBe('お渡しした現金');
    expect(v.money.em).toBe('✓ 記入済');
    expect(v.main).toEqual({ action: 'exit', label: '新規伝票を作成', ghost: false });
    expect(v).toMatchObject({ action: null, menuVoid: true });
    expect(v.hint.text).toBe('この伝票は終わりました · 次の車は新規伝票へ');
    const tab = resolveRailCheckout(buy({ visualState: 'confirmed', locked, exit: { kind: 'switch', tabId: 'b', ordinal: 2, label: '空きタブへ（2枚目）' } }), t);
    expect(tab.main.label).toBe('空きタブへ（2枚目）');
    expect(tab.hint.text).toBe('この伝票は終わりました · 空きタブへ移ります');
  });

  it('作廃: 灰・主釦は白地の新規・工具は説明・状態行の右端も取消も空', () => {
    const v = resolveRailCheckout(buy({ visualState: 'void', locked: NO_LOCK }), t);
    expect(v.money.tone).toBe('void');
    expect(v.money.label).toBe('この伝票は作廃です');
    expect(v.main).toEqual({ action: 'exit', label: '新規伝票を作成', ghost: true });
    expect(v.tools).toBe('voidNote');
    expect(v).toMatchObject({ action: null, menuVoid: false });
  });
});

describe('販売の金額卡（152: 主役は伝票合計）', () => {
  const sale = (over: Partial<RailCheckoutInput> = {}) => buy({
    isSale: true, totalAmount: 330000, taxAmount: 30000, bundleTotal: 330000, breakdown: null, box: { kind: 'none' }, ...over,
  });

  it('編集中: 橙・大きな数＝伝票合計・消費税の行に税率の切替（押せる）', () => {
    const v = resolveRailCheckout(sale(), t);
    expect(v.kind).toBe('sale');
    expect(v.money.tone).toBe('sale');
    expect(v.money.big).toBe('¥330,000');
    expect(v.money.tier).toBe(56);
    expect(v.money.rows.map(r => r.label)).toEqual(['税抜合計', '消費税 （10%）', 'お受け取り', '差し引き']);
    expect(v.money.rows[1].rateToggle).toEqual({ rate: 10, next: 8, enabled: true });
    expect(v.money.rows[2].value).toBe('現金');
  });

  it('未計上: 主釦＝売鉄記録へ記入・税率は押せない', () => {
    const v = resolveRailCheckout(sale({ visualState: 'saleUnconfirmed', locked: { primary: 'saleRecord', editReturn: true, voidTransaction: false } }), t);
    expect(v.main).toEqual({ action: 'saleRecord', label: '売鉄記録へ記入', ghost: false });
    expect(v.status.label).toBe('印刷済 · 未計上');
    expect(v.money.rows[1].rateToggle?.enabled).toBe(false);
    expect(v).toMatchObject({ action: 'editReturn', menuVoid: false });
  });

  it('計上済: 白・「✓ 計上済」・主釦は次へ', () => {
    const v = resolveRailCheckout(sale({ visualState: 'saleConfirmed', locked: { primary: null, editReturn: true, voidTransaction: false } }), t);
    expect(v.money.tone).toBe('done');
    expect(v.money.em).toBe('✓ 計上済');
    expect(v.main.action).toBe('exit');
  });
});

describe('打印後の大秤の席（Q2 甲）', () => {
  const idle = { detailsOnIpad: false, printConfirmOpen: false, savedClean: false, weightFocus: false, woken: false };
  it('ロックした状態はいつも計量表（呼び戻し・光標があっても）', () => {
    for (const s of ALL_STATES) {
      const locked = LOCKED_VISUAL_STATES.includes(s);
      expect(scaleCardPhase({ ...idle, visualState: s, woken: true, weightFocus: true }) === 'locked', s).toBe(locked);
    }
  });
});

describe('取数が終わったら大秤の格は退く（11-19 4 問とも推荐）', () => {
  const idle = { visualState: 'ready' as const, detailsOnIpad: false, printConfirmOpen: false, savedClean: false, weightFocus: false, woken: false };
  it('編集中で何も終わっていなければ大秤のまま', () => {
    expect(scaleCardPhase(idle)).toBe('live');
    expect(scaleCardPhase({ ...idle, visualState: 'modified' })).toBe('live');
  });
  it('起点: 明細を iPad へ送った・「印刷できましたか」・保存して直していない → 退く', () => {
    expect(scaleCardPhase({ ...idle, detailsOnIpad: true })).toBe('rest');
    expect(scaleCardPhase({ ...idle, printConfirmOpen: true, visualState: 'saved' })).toBe('rest');
    expect(scaleCardPhase({ ...idle, savedClean: true, visualState: 'saved' })).toBe('rest');
  });
  it('重量の格に光標が在る・呼び戻した → 大秤に戻る', () => {
    expect(scaleCardPhase({ ...idle, savedClean: true, visualState: 'saved', weightFocus: true })).toBe('live');
    expect(scaleCardPhase({ ...idle, detailsOnIpad: true, woken: true })).toBe('live');
  });
  it('取数が新しく終わった瞬間だけ true（呼び戻しを解く）', () => {
    const f = { detailsOnIpad: false, printConfirmOpen: false, savedClean: false };
    expect(scaleRestEntered(f, { ...f, detailsOnIpad: true })).toBe(true);
    expect(scaleRestEntered(f, { ...f, printConfirmOpen: true })).toBe(true);
    expect(scaleRestEntered(f, { ...f, savedClean: true })).toBe(true);
    expect(scaleRestEntered({ ...f, savedClean: true }, { ...f, savedClean: true })).toBe(false);
    expect(scaleRestEntered({ ...f, printConfirmOpen: true }, f)).toBe(false);
  });
  it('呼び戻し: 新しく終われば解く・iPad から戻れば立てる・受付ごと外れたら立てない', () => {
    const e = { detailsOnIpad: false, printConfirmOpen: false, savedClean: true, ipadLinked: true };
    expect(scaleWokenAfter(e, { ...e, detailsOnIpad: true }, true)).toBe(false);
    expect(scaleWokenAfter({ ...e, detailsOnIpad: true }, e, false)).toBe(true);
    expect(scaleWokenAfter({ ...e, detailsOnIpad: true }, { ...e, ipadLinked: false }, false)).toBe(false);
    expect(scaleWokenAfter(e, e, true)).toBe(true);
    expect(scaleWokenAfter(e, e, false)).toBe(false);
  });
  it('光標: 重量の格で true・大秤の格の中は今のまま・他へ移れば false', () => {
    expect(weightFocusAfter(false, 'weight')).toBe(true);
    expect(weightFocusAfter(true, 'scaleCard')).toBe(true);
    expect(weightFocusAfter(false, 'scaleCard')).toBe(false);
    expect(weightFocusAfter(true, 'other')).toBe(false);
  });
});

describe('② 小秤の単は大秤の格を退かせる（大王 2026-12-05 D 稿 7BtAJkyZ「全按草稿做」）', () => {
  const idle = { visualState: 'modified' as const, detailsOnIpad: false, printConfirmOpen: false, savedClean: false, weightFocus: false, woken: false };
  it('小秤の単なら退く。🔴 重量の格を押しても戻らない（小秤の重さを打つたびに大秤が起きていた）', () => {
    expect(scaleCardPhase({ ...idle, smallQuiet: true })).toBe('rest');
    expect(scaleCardPhase({ ...idle, smallQuiet: true, weightFocus: true })).toBe('rest');
  });
  it('呼び戻せば大秤に戻る・鎖定はいつも計量表', () => {
    expect(scaleCardPhase({ ...idle, smallQuiet: true, woken: true })).toBe('live');
    expect(scaleCardPhase({ ...idle, smallQuiet: true, woken: true, visualState: 'printed' })).toBe('locked');
  });
  it('小秤の単でなければ今までどおり', () => {
    expect(scaleCardPhase({ ...idle, smallQuiet: false, weightFocus: true })).toBe('live');
    expect(scaleCardPhase(idle)).toBe('live');
  });

  const row = (grossWeight: string, emptyWeight = '', scale?: { gross?: 'truck' | 'other' }) => ({ grossWeight, emptyWeight, scale });
  const quiet = { ...idle, smallQuiet: true };
  it('「手入力 N 回・大秤は読んでいません」: 手で打った重さの数', () => {
    expect(scaleRestSmall(quiet, [row('12.5'), row('230', '20')], false)).toEqual({ typed: 3 });
    expect(scaleRestSmall(quiet, [row('12.5'), row('')], false)).toEqual({ typed: 1 });
  });
  it('言い切れない時は言わない: 印がある・保存した・700kg 以上がある・何も打っていない', () => {
    expect(scaleRestSmall(quiet, [row('3560', '', { gross: 'truck' }), row('12.5')], false)).toBeNull();
    expect(scaleRestSmall(quiet, [row('12.5', '', { gross: 'other' })], false)).toBeNull();
    expect(scaleRestSmall(quiet, [row('12.5')], true)).toBeNull();
    expect(scaleRestSmall(quiet, [row('700'), row('12.5')], false)).toBeNull();
    expect(scaleRestSmall(quiet, [row('')], false)).toBeNull();
  });
  it('退いた訳が小秤の単だけの時だけ（iPad へ送った・呼び戻した・鎖定は今までどおり）', () => {
    expect(scaleRestSmall({ ...quiet, detailsOnIpad: true }, [row('12.5')], false)).toBeNull();
    expect(scaleRestSmall({ ...quiet, woken: true }, [row('12.5')], false)).toBeNull();
    expect(scaleRestSmall({ ...quiet, visualState: 'printed' }, [row('12.5')], false)).toBeNull();
    expect(scaleRestSmall(idle, [row('12.5')], false)).toBeNull();
  });
});

describe('打印後の大秤の計量表（Q2 甲）', () => {

  it('総重量・皮重・引き・正味を足す（kg 以外の行は重さに足さない・空行は数えない）', () => {
    const w = railWeighing([
      { productName: '鉄 A', unit: 'kg', grossWeight: '12480', emptyWeight: '7350', dustDeduction: '100', weightDeduction: '30', netWeight: '5000',
        scale: { gross: 'truck', tare: 'truck' } },
      { productName: 'バッテリー', unit: '個', grossWeight: '3', emptyWeight: '', netWeight: '3' },
      { productName: '', unit: 'kg', grossWeight: '', emptyWeight: '', netWeight: '' },
    ]);
    expect(w).toMatchObject({ gross: 12480, tare: 7350, deduct: 130, lines: 2 });
    expect(w.net).toEqual([{ unit: 'kg', quantity: 5000 }, { unit: '個', quantity: 3 }]);
    expect(w.source).toEqual({ scale: 2, manual: 1 });
  });

  it('railCellOrigin: 大秤の読み値だけが truck・複写と小秤は other・手で直したら印は無い（#1757 Codex P2）', () => {
    const row = (gross: string, mark: NonNullable<NonNullable<Parameters<typeof railCellOrigin>[0]['scaleMarks']>['gross']>) =>
      ({ grossWeight: gross, emptyWeight: '', scaleMarks: { gross: mark } });
    expect(railCellOrigin(row('1200', { kind: 'scale', source: 'truck', seq: 1, value: 1200 }), 'gross')).toBe('truck');
    expect(railCellOrigin(row('1200', { kind: 'copy', value: 1200 }), 'gross')).toBe('other');
    expect(railCellOrigin(row('12.5', { kind: 'scale', source: 'small', seq: 1, value: 12.5 }), 'gross')).toBe('other');
    expect(railCellOrigin(row('1300', { kind: 'scale', source: 'truck', seq: 1, value: 1200 }), 'gross')).toBeUndefined();
    expect(railCellOrigin({ grossWeight: '1200', emptyWeight: '' }, 'gross')).toBeUndefined();
  });

  it('複写・小秤の格は「大秤から」にも「手入力」にも数えない', () => {
    const w = railWeighing([
      { productName: '鉄 A', unit: 'kg', grossWeight: '1200', emptyWeight: '200', netWeight: '1000', scale: { gross: 'truck', tare: 'other' } },
      { productName: '鉄 B', unit: 'kg', grossWeight: '900', emptyWeight: '300', netWeight: '600', scale: { gross: 'other' } },
    ]);
    expect(w.source).toEqual({ scale: 1, manual: 1 });
  });

  it('大秤の印が 1 つも無い（開き直した伝票）は回数を出さない —— 数えられないものを「手入力」と言わない', () => {
    const w = railWeighing([{ productName: '鉄 A', unit: 'kg', grossWeight: '1000', emptyWeight: '500', netWeight: '500' }]);
    expect(w.source).toBeNull();
    expect(w.lines).toBe(1);
  });
});

describe('railOverrideHint（提示行の一言の順位）', () => {
  const base = {
    locked: false, printLoading: false, printCueKind: 'none', printCueAuto: false, soundLocked: false,
    forcedNotice: null, forcePrintNeedsInput: false, fieldReturnedKey: null,
  } as const;

  it('何も無ければ null（状態の字が出る）', () => {
    expect(railOverrideHint(base, t)).toBeNull();
  });

  it('受付の確認中がいちばん先', () => {
    expect(railOverrideHint({ ...base, printLoading: true, forcedNotice: { time: '10:00', by: '甲' } }, t))
      .toEqual({ tone: 'blue', text: t('slip.print.preparingReception') });
  });

  it('印刷の合図は強制印刷の記録より先・音の注意も同じ行', () => {
    const h = railOverrideHint({ ...base, printCueKind: 'waiting', soundLocked: true, forcedNotice: { time: '10:00', by: '甲' } }, t)!;
    expect(h.tone).toBe('blue');
    expect(h.text).toContain(t('slip.printCue.waiting'));
    expect(h.text).toContain(t('slip.printCue.soundLocked'));
  });

  it('鎖定後は合図のうち「確認しました」だけ（底部条と同じ）', () => {
    expect(railOverrideHint({ ...base, locked: true, printCueKind: 'waiting' }, t)).toBeNull();
    expect(railOverrideHint({ ...base, locked: true, printCueKind: 'printedConfirmed' }, t)?.tone).toBe('ok');
  });

  it('強制印刷の記録（橙）→ 足りない物 → 外場から戻した、の順', () => {
    const all = { ...base, forcedNotice: { time: '10:00', by: '甲' }, forcePrintNeedsInput: true, fieldReturnedKey: 'field.band.printBlocked' as const };
    expect(railOverrideHint(all, t)).toEqual({ tone: 'orange', text: t('slip.forcePrint.done', { time: '10:00', by: '甲' }) });
    expect(railOverrideHint({ ...all, forcedNotice: null }, t)).toEqual({ tone: 'mut', text: t('slip.forcePrint.needsInput') });
    expect(railOverrideHint({ ...all, forcedNotice: null, forcePrintNeedsInput: false }, t))
      .toEqual({ tone: 'orange', text: t('field.band.printBlocked') });
  });
});
