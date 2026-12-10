import { isPayLater } from './payLater';
import type { TranslationKey } from '../i18n';
/**
 * 開単画面の「実行オプション」に何を出すか。
 *
 * <p><b>大王の依頼（2026-08-08）</b>:「LINE 原则上不需要了，但是我没办法去除或
 * 设置这里的默认勾选项目」。調べると、トグル5つは画面に<b>べた書きの配列</b>で、
 * 既定値も全部 true のべた書き。<b>通知設定を一度も見ていなかった</b>。</p>
 *
 * <p>そのため LINE を設定で切っても画面は ON のままで、押すと後端が
 * {@code result.put("line", "disabled")} を返して何も起きない —
 * <b>送ったつもりになる</b>状態だった。</p>
 *
 * <p><b>設計の要点</b>: 混ざっていた 2 つの問いを分ける。</p>
 * <table>
 *   <tr><td>「この会社は LINE を使うのか」</td><td>= <b>設定</b>（ADMIN・年1回変わる）</td></tr>
 *   <tr><td>「この伝票では今回だけ飛ばすか」</td><td>= <b>例外</b>（毎単変わりうる）</td></tr>
 * </table>
 * <p>前者の答えは既に {@code notification_settings} にある。だから新しい表も列も
 * Flyway 番号も要らない — <b>画面が設定を読みに行けばいいだけ</b>。</p>
 */

import type { SlipActionFlags } from '../stores/useSlipActionStore';
import { PAYMENT_CONFIRM_ACTION_LABEL, SALE_RECORD_ACTION_LABEL } from './slipStatusLabels';

/** `GET /notifications/status` の返り。チャネルを足したら後端の端点にも足すこと */
export interface NotificationChannelStatus {
  emailEnabled?: boolean;
  lineEnabled?: boolean;
  slackEnabled?: boolean;
}

export type SlipActionKey = keyof SlipActionFlags;

/**
 * その伝票が「売り」か。<b>記帳の行を出すかどうかの唯一の判定。</b>
 *
 * <p>販売伝票は出納帳に記録できない — 後端 {@code CashManagementService} が
 * 例外で拒否し、{@code SlipService.confirmLedgerEntry} は
 * {@code SALE_NOT_ALLOWED} を返す。それでも画面には行が出て押せたので、
 * 大王の実機では<b>7 秒の自動記帳が走り切ってから赤字で失敗</b>していた
 * （2026-08-18 の報告）。押せる場所に置かないのが唯一の直し方。</p>
 */
export function isSaleSlipType(slipType?: string | null): boolean {
  return slipType === 'SALE';
}

export interface SlipActionOption {
  key: SlipActionKey;
  label: string;
  /**
   * 画面表示用の翻訳キー。<b>label（日本語）は呼び名の正本として不動</b>
   * （slipActionOptions.test.ts が逐字固定・改名は slipStatusLabels 1 箇所）。
   * 描画側は t(labelKey) を使う。
   */
  labelKey: TranslationKey;
  /** 画面での色。既存の並びをそのまま保つ */
  color: string;
}

/**
 * 通知チャネルに対応する行。<b>設定で OFF なら行ごと消える</b>（大王の裁定）。
 * グレーで残すのではなく消すのは、押せないものが常時1行を占め続けるのが無駄だから。
 */
const CHANNEL_OPTIONS: readonly (SlipActionOption & { flag: keyof NotificationChannelStatus })[] = [
  { key: 'doEmail', label: 'メール', labelKey: 'slip.action.emailLabel', color: 'text-orange-500', flag: 'emailEnabled' },
  { key: 'doLine', label: 'LINE', labelKey: 'slip.action.lineLabel', color: 'text-green-500', flag: 'lineEnabled' },
  { key: 'doSlack', label: 'Slack', labelKey: 'slip.action.slackLabel', color: 'text-rose-500', flag: 'slackEnabled' },
] as const;

/**
 * 常に出る行。<b>通知チャネルではない</b>ので設定を持たない（大王の裁定で現状維持）。
 *
 * <p>特に記帳に「既定で OFF」の口を開けてはいけない — 出納帳に載らない伝票が
 * 静かに増え、締めのたびに合わない額を探すことになる。</p>
 */
const ALWAYS_OPTIONS: readonly SlipActionOption[] = [
  { key: 'doPrint', label: '印刷', labelKey: 'slip.action.print', color: 'text-blue-500' },
  // ⚠️ 呼び名はべた書きしない。出どころは slipStatusLabels（唯一の正本）。
  //    べた書きに戻すと、改名のたびにここ 1 箇所だけ古い言葉が残る
  //    （2026-08-14 に監査タイムラインで実際に起きた形）。
  { key: 'doLedger', label: PAYMENT_CONFIRM_ACTION_LABEL, labelKey: 'slip.action.paymentConfirm', color: 'text-purple-500' },
] as const;

/**
 * 売り伝票のときに<b>記帳の代わりに</b>出る行（V48）。
 *
 * <p>買いは出納帳、売りは売鉄記録（＋売掛金）。大王の言葉:
 * 「买货就是出纳账，卖货就是卖铁记录」。動詞を「記入」で揃えてあるので、
 * 同じ種類の操作だと一目で分かる。</p>
 *
 * <p><b>2 つが同時に出ることは無い。</b> 伝票は買いか売りのどちらかで、
 * 後端も相手側を拒否する（記帳は SALE を、計上は PURCHASE を弾く）。</p>
 */
const SALE_RECORD_OPTION: SlipActionOption = {
  key: 'doSaleRecord',
  label: SALE_RECORD_ACTION_LABEL,
  labelKey: 'slip.action.saleRecord',
  color: 'text-purple-500',
};

/**
 * 画面に出す行を、元の並び（印刷 → メール → LINE → Slack → 記帳）のまま返す。
 *
 * <p>⚠️ <b>status が未取得（undefined）のときは全部出す</b>。読み込み中に行が消えて
 * また生えるとチラつくし、「設定を読めなかった」を「無効」と同じ扱いにすると、
 * 通信が不安定な日に黙って通知が止まる。<b>分からないときは減らさない</b>。</p>
 */
export function visibleActionOptions(
  status?: NotificationChannelStatus | null,
  slipType?: string | null,
  paymentMethod?: string | null
): SlipActionOption[] {
  const [print, ledger] = ALWAYS_OPTIONS;
  const channels = CHANNEL_OPTIONS.filter((c) => (status ? status[c.flag] !== false : true)).map(
    ({ key, label, labelKey, color }) => ({ key, label, labelKey, color })
  );
  // 記入先は伝票の性質で決まる — 買いは出納帳、売りは売鉄記録。
  // ⚠️ チャネルと違い、これは<b>設定ではなく伝票の性質</b>。
  // 「分からないときは減らさない」はチャネル側の方針で、ここには効かせない —
  // slipType が未指定なら仕入扱い（＝出納帳へ記入）が既定。
  if (isSaleSlipType(slipType)) return [print, ...channels, SALE_RECORD_OPTION];
  // 後日払い: 今日は現金を渡さないので、出納帳へは「未払い一覧」の支払う（払った日）でしか入らない。
  // 行ごと消す —— 出したままだと印刷と同時に記入を頼み、後端に拒まれる（大王 2026-09-27）
  if (isPayLater(paymentMethod)) return [print, ...channels];
  return [print, ...channels, ledger];
}

/**
 * 既定のチェック状態。
 *
 * <p>実行後に既定へ戻す挙動（`reset()`）は<b>残す</b> — 一度印刷を切ったら
 * その端末では永久に印刷されなくなる、という事故を防ぐ安全装置だから。
 * 変えるのは「既定」の中身のほうで、<b>使っていないチャネルは既定で OFF</b> にする。</p>
 *
 * <p>消えている行のフラグを true のまま残すと、画面に無いのに送信要求だけ飛ぶ。
 * 後端が弾くので実害は出ないが、実行結果に "disabled" が並んで読みにくくなる。</p>
 */
export function defaultActionFlags(status?: NotificationChannelStatus | null): SlipActionFlags {
  const on = (flag: keyof NotificationChannelStatus) => (status ? status[flag] !== false : true);
  return {
    doPrint: true,
    // 伝票ごとのメールは既定で送らない（大王 2026-10-18 問答卡: メールは日報・週報・月報だけ、
    // 伝票ごとは Slack のカード）。チェックを入れれば今まで通りその伝票だけ送れる。
    doEmail: false,
    doLine: on('lineEnabled'),
    doSlack: on('slackEnabled'),
    doLedger: true,
    doSaleRecord: true,
  };
}

/**
 * 保存されているフラグを、いまの設定に合わせて均す。
 *
 * <p>localStorage に「LINE = ON」が残っている端末がある（今の実装が全部 true で
 * 永続化しているため）。設定で切った後もその端末だけ送信要求を出し続けるので、
 * <b>消えたチャネルは強制的に false</b> にする。人が選んだ値を残すのは、
 * いま画面に出ている行だけ。</p>
 */
export function reconcileActionFlags(
  saved: SlipActionFlags,
  status?: NotificationChannelStatus | null,
  slipType?: string | null,
  paymentMethod?: string | null
): SlipActionFlags {
  const visible = new Set(visibleActionOptions(status, slipType, paymentMethod).map((o) => o.key));
  const out = { ...saved };
  (Object.keys(out) as SlipActionKey[]).forEach((k) => {
    if (!visible.has(k)) out[k] = false;
  });
  return out;
}

/**
 * 「実行」ボタンの脇に出す要約用。出ている行のうち何個が ON か。
 * 全部 OFF のときに実行を押すと保存だけされる — その状態を数字で見せるため。
 */
export function countEnabledActions(
  flags: SlipActionFlags,
  status?: NotificationChannelStatus | null,
  slipType?: string | null,
  paymentMethod?: string | null
): { on: number; total: number } {
  const visible = visibleActionOptions(status, slipType, paymentMethod);
  return { on: visible.filter((o) => flags[o.key]).length, total: visible.length };
}

export interface SlipActionPresentation {
  primaryLabelKeys: TranslationKey[];
  actionLabelKeys: TranslationKey[];
}

/**
 * 今回行うことを、主ボタンと常駐する全操作の要約へ表示する。
 * 呼び側は実行処理と同じ actionOptions / effectiveFlags を渡す。
 * 印刷・記入を主ボタンへ優先するが、通知は全操作の要約に必ず残す。
 * 表示だけを返し、実行フラグや保存・印刷の可否には触れない。
 */
export function resolveSlipActionPresentation(
  actionOptions: readonly SlipActionOption[],
  effectiveFlags: Readonly<SlipActionFlags>
): SlipActionPresentation {
  const enabled = actionOptions.filter(option => effectiveFlags[option.key]);
  if (enabled.length === 0) {
    return {
      primaryLabelKeys: ['slip.exec.saveOnly'],
      actionLabelKeys: ['slip.exec.saveOnly'],
    };
  }
  const primary = enabled.filter(option =>
    option.key === 'doPrint' || option.key === 'doLedger' || option.key === 'doSaleRecord'
  );
  return {
    primaryLabelKeys: (primary.length > 0 ? primary : enabled).map(option => option.labelKey),
    actionLabelKeys: enabled.map(option => option.labelKey),
  };
}

/* ========================================================================
 *  完了伝票（ロック側）のクイックボタン
 * ===================================================================== */

export type LockedActionKey = 'print' | 'email' | 'line' | 'slack';

/**
 * ロックされた伝票のツールバーに、どのボタンを出すか。
 *
 * <p><b>作廃では 1 つも出さない。</b> 2026-08-08、売掛金窓・打印窓の掃査で判明:</p>
 * <ul>
 *   <li><b>作廃伝票から Mail/LINE/Slack が実際に飛ぶ</b>。しかも件名は
 *       「伝票 No.XXX が<b>作成されました</b>」で、受け手に取消と分かる手掛かりが無い。
 *       取消通知も別途出ないので<b>打ち消せない</b></li>
 *   <li><b>作廃伝票が印刷でき、紙に作廃の痕跡が無い</b>。しかも `isReprint` に VOID が
 *       無いため「初回印刷」経路に落ち、新しい印刷スナップショットまで積まれる。
 *       印刷履歴の上では「その日に初めて刷られた有効伝票」に見える</li>
 * </ul>
 *
 * <p>⚠️ <b>これは前端の防御であって、最終層ではない。</b> 後端
 * （`SlipService.executeActions` の email/line/slack 枝、`SlipPrintService.renderPrintPdf`）
 * に VOID ガードが無いので、API 直叩き・古いバンドル・将来の別導線で再発する。
 * 後端側は売掛金窓が担当（2026-08-08 の分担）。</p>
 *
 * <p>通知チャネルは設定にも従う — 「新規では LINE が無いのに、完了伝票には LINE がある」
 * を作らない（打印窓の指摘）。印刷は通知チャネルではないので設定を持たない。</p>
 */
export function visibleLockedActions(
  visualState?: string | null,
  status?: NotificationChannelStatus | null
): LockedActionKey[] {
  if (visualState === 'void') return [];

  const on = (flag: keyof NotificationChannelStatus) => (status ? status[flag] !== false : true);
  const out: LockedActionKey[] = ['print'];
  if (on('emailEnabled')) out.push('email');
  if (on('lineEnabled')) out.push('line');
  if (on('slackEnabled')) out.push('slack');
  return out;
}

/**
 * その印刷が「初回」か「再印刷」か。
 *
 * <p><b>作廃は再印刷側へ倒す。</b> 初回扱いだと後端が
 * <b>新しい印刷スナップショットを insert</b> してしまい、印刷履歴の上で
 * 「その日に初めて刷られた有効伝票」になる（売掛金窓・打印窓の指摘）。
 * そもそも作廃はボタン自体を出さないが、<b>状態の分類としても初回ではない</b> —
 * 別経路から来たときの保険として、ここでも倒しておく。</p>
 */
export function isReprintStatus(slipStatus?: string | null): boolean {
  return slipStatus === 'PRINTED' || slipStatus === 'LEDGER_CONFIRMED' || slipStatus === 'VOID';
}

/**
 * その伝票から紙を出してよいか。<b>印刷・PDF のボタンを出すかどうかは、必ずここで判定する。</b>
 *
 * <p>後端 `SlipService.assertPrintable()` の鏡。あちらは 409 を返す最終防護層で、
 * こちらは「押せてしまう前に消す」層。<b>片方だけでは足りない</b> —
 * 後端が無ければ API 直叩きで紙が出るし、前端が無ければ押せるのに必ず失敗する。</p>
 *
 * <p><b>2026-08-09 の事故</b>: 後端ガードだけを先に本番へ出したところ、
 * 取引履歴（一覧・モバイルカード・詳細モーダル）と現金管理（出納帳）の
 * <b>印刷・PDF ボタン計5つが、作廃伝票で 409 になった</b>。
 * 作廃行は非表示ではなく `opacity-40` で一覧に残るので押せてしまう。
 * `visibleLockedActions` は開単画面（`SlipForm`）専用で、この2ページには効いていなかった。</p>
 *
 * <p>⚠️ <b>新しく印刷・PDF の導線を足すときは、必ずこれで囲うこと。</b>
 * 条件を各ページに書き写すと、書き忘れた場所からまた同じ事故が出る
 * （作廃の防護は 2026-08-08 に 4 件連続で同じ根から漏れている）。</p>
 */
export function canPrintSlip(slipStatus?: string | null): boolean {
  return slipStatus !== 'VOID';
}

/**
 * その伝票の写真を足したり消したりしてよいか。
 * <b>写真の追加・削除の導線を出すかどうかは、必ずここで判定する。</b>
 *
 * <p>後端 `SlipService.assertPhotoMutable()` の鏡。あちらは 409 を返す最終防護層で、
 * こちらは「押せてしまう前に消す」層。{@link canPrintSlip} と同じ対の関係。</p>
 *
 * <p><b>閲覧は止めない。</b> 作廃した取引に何が写っていたかは追えるべきなので、
 * 消すのは「追加」と「削除」のボタンだけ。写真そのものは表示し続ける。</p>
 *
 * <p>⚠️ <b>状態が分からないときは true</b>（減らさない）。一覧が status を持たない
 * 経路から来ても導線が消えないようにする。最終的な門は後端の 409。</p>
 */
export function canEditSlipPhotos(slipStatus?: string | null): boolean {
  return slipStatus !== 'VOID';
}

/** 後端が「テスト伝票なので通知しない」と返す値（`SlipService.TEST_NOT_SENT`）。成功・失敗のどちらにも見せない。 */
export const TEST_SLIP_NOT_SENT = 'test';
