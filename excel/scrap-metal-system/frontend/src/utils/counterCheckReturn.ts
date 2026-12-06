import type { TranslationKey } from '../i18n/types';

/**
 * 客が iPad で<b>どうやって本人確認を通したか</b>を PC 側で受け取る判断（便6 段6）。
 *
 * <h2>なぜ操作員に知らせる必要があるか</h2>
 *
 * <p>受付が走っている間、操作員には<b>段の名前しか見えない</b>（裁定 3-3: 客が入力して
 * いる中身は送信されるまで見せない）。だから「この客は証件を出したのか、出せなくて
 * 申告と署名で通したのか」は、<b>受け取った瞬間に一度だけ</b>言わないと永久に見えない。</p>
 *
 * <p>台帳（`slip_legal_ledger.antique_check_method`）には正しく残るが、
 * それは後で紙に刷って読むものであって、<b>いま目の前に立っている客</b>の話ではない。
 * 銅を含む取引かどうかで法律の扱いが変わる（金属盗対策法は提示以外を認めない）ので、
 * 操作員がその場で知っているのと知らないのとでは意味が違う。</p>
 *
 * <h2>🔴 止めない・責めない</h2>
 *
 * <p>大王の裁定（2026-09-17）: 証件を出せない客からも<b>照買う</b>。だからこれは
 * <b>報せであって門ではない</b> —— 何も押させないし、何も塞がない
 * （`guard-must-offer-an-exit`: 出口の無い護りを作らない）。</p>
 *
 * <p>🔴 <b>銅かどうかはここで判定しない。</b>前端に銅の判定は 1 つも無く、
 * 唯一の口径は後端の `CopperGate`。ここで書き起こすと<b>同じ規則が 2 か所</b>になり、
 * 片方だけ直る日が必ず来る（`fix-the-shape-not-the-callsite`）。
 * 台帳の `theft_law_check` は後端が `CopperGate` を通して決めている。</p>
 */

/** 古物営業法 施行規則 15 条 1 項の「確認の方法」。台帳の列と同じ語彙。 */
export type CounterCheckMethod = 'ID_PRESENTED' | 'DECLARATION_AND_SIGNATURE' | 'REUSED_FRONT_SIGNATURE_ONLY' | 'NAME_SIGNATURE_ONLY' | 'UNKNOWN';

export interface CounterCheckNotice {
  method: CounterCheckMethod;
  /** 操作員へ出す一行。<b>null = 何も出さない</b>（平常の便で通知を鳴らさない） */
  messageKey: TranslationKey | null;
  /** 差し込み。第④種のときだけ中身が入る */
  params: { occupation: string; age: string };
}

const clean = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * 送られて来た受付の中身から「確認の方法」を読む。
 *
 * <p>判定は<b>1 つだけ</b>: この接客で証件の中身を読めたか（`idDocument` が在るか）。
 * 読めていなければ、忘れた客も・持っていない客も・複合機が不調だった便も、
 * 法律上は等しく第④種（申告および署名）を踏むしかない。</p>
 *
 * <p>⚠️ <b>署名まで確かめてから第④種と名乗る。</b>申告だけでは規則 15 条 1 項 4 号を
 * 満たさない。署名が無い便は `UNKNOWN` に倒し、何も言わない ——
 * 合法だと言い切れないものを「確認しました」と報せるほうが悪い。</p>
 *
 * @param submittedJson `counter_sessions.submitted_json`（客が送信した中身）
 * @param signed        この受付に署名が在るか
 */
export function counterCheckNotice(
  submittedJson: string | null | undefined,
  signed: boolean
): CounterCheckNotice {
  const none: CounterCheckNotice = {
    method: 'UNKNOWN', messageKey: null, params: { occupation: '', age: '' },
  };
  if (!submittedJson) return none;
  let root: unknown;
  try {
    root = JSON.parse(submittedJson);
  } catch {
    return none;   // 読めないものを推測で埋めない
  }
  /* ⚠️ 配列も `typeof 'object'` を通る。`'[]'` が来ると素通りして
     「申告だけの便」に化けた（試験が拾った）—— 形が違うものは推測で埋めない。 */
  if (typeof root !== 'object' || root === null || Array.isArray(root)) return none;
  const obj = root as Record<string, unknown>;

  /* 🔴 司機直接署名（Q-21・大王 2026-10-08「確認済みとして扱う」）: 申告の頁を通っていない。
     サーバが作った来歴 REUSED_FRONT_DIRECT を<b>独立の method</b>として読み、第④種「申告＋署名」とは名乗らない
     （台帳の REUSED_FRONT_SIGNATURE_ONLY と同じ読み。報せは出さない） */
  const source = (typeof obj.declarationSource === 'object' && obj.declarationSource !== null)
    ? obj.declarationSource as Record<string, unknown> : {};
  if (source.kind === 'REUSED_FRONT_DIRECT') {
    return { method: 'REUSED_FRONT_SIGNATURE_ONLY', messageKey: null, params: { occupation: '', age: '' } };
  }
  /* B2（大王 2026-10-10／10-11）: 銅なし・1 万円未満で証件を読まなかった便。本人確認の要らない取引なので
     第④種「申告＋署名」とは名乗らない（来歴 NAME_SIGN はサーバだけが作る）。報せも出さない */
  if (source.kind === 'NAME_SIGN') {
    return { method: 'NAME_SIGNATURE_ONLY', messageKey: null, params: { occupation: '', age: '' } };
  }

  // 証件を読めた便は平常。何も鳴らさない（毎回鳴る報せは読まれなくなる）
  if (obj.idDocument != null) {
    return { method: 'ID_PRESENTED', messageKey: null, params: { occupation: '', age: '' } };
  }
  if (!signed) return none;

  const declared = (typeof obj.declared === 'object' && obj.declared !== null)
    ? obj.declared as Record<string, unknown>
    : {};
  return {
    method: 'DECLARATION_AND_SIGNATURE',
    messageKey: 'slip.counterCheck.declaration',
    params: { occupation: clean(declared.occupation), age: clean(declared.age) },
  };
}
