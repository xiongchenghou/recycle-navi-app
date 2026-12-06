import type { CounterSession, CounterStatus, CounterStep } from '../api/counter';
import type { TranslationKey } from '../i18n/types';
import { isLockedVisualState, type TabVisualState } from './slipTabState';
import { foldCounterName } from './counterFlow';

/**
 * PC の受付条（伝票画面に流し込まれる 1 行）の判断（V93・便 2）。
 *
 * <h2>🔴 この帯は弾窓ではない</h2>
 *
 * <p>大王の裁定 2026-09-04（スキャン帯について）:「不耽误此时订单上的任何操作，
 * 也不耽误标签间的跳转」。受付条も同じ —— 客が iPad を触っている間、
 * 操作員は品目を打ち、保存し、印刷し、タブを移れる。</p>
 *
 * <h2>🔴 進行中は「段の名前」しか出さない（裁定 3-3）</h2>
 *
 * <p>客が入力している中身は<b>送信されるまで見えない</b>。覗けると、
 * 操作員が肩越しに読んでいるのと同じことになる。</p>
 */

export type CounterStripTone = 'running' | 'paused' | 'ready' | 'ended';

/** Ordinary details may be collapsed; unresolved identity and routing warnings stay visible. */
export function compactCounterDetails(input: {
  compact: boolean; managementOnly: boolean; stranded: boolean;
  candidateCount: number; legacyCount: number; identityTone?: string;
  /** v3.2 T3a: 帯の知らせ（②④⑤⑥）の件数。1 件でもあれば畳まない（一行で知らせる物を釦の奥に隠さない） */
  noticeCount?: number;
}): boolean {
  return input.compact && !input.managementOnly && !input.stranded &&
    input.candidateCount === 0 && input.legacyCount === 0 && input.identityTone !== 'ask'
    && !(input.noticeCount && input.noticeCount > 0);
}

export interface CounterStripFace {
  tone: CounterStripTone;
  /** 太字で出す一行 */
  titleKey: TranslationKey;
  /** いま押せる操作。<b>押せないものは出さない</b>（灰色の釦を並べない） */
  canSuspend: boolean;
  canResume: boolean;
  canCancel: boolean;
  /** 客が送り返した。ここを押して初めて主档へ書く資格ができる */
  canCollect: boolean;
  /**
   * 明細を iPad へ送れるか（便 3）。
   *
   * <p>🔴 <b>自動で送らない</b>（裁定 47-4 の延長）。打っている途中の半端な明細が
   * 客の画面に流れると、客は「まだ増えるのか」が判らず、操作員は直すたびに
   * 客の視線を引く。送る瞬間を人が決める。</p>
   *
   * <p>走っている間だけ。中断中に送ると、iPad は待機画面なので
   * 「送ったのに何も起きない」になる。</p>
   */
  canPushDetails: boolean;
  /** 人が結末を見た後、帯を畳めるか */
  canDismiss: boolean;
  /**
   * 🔴 <b>送った先の iPad が、いま落ちている</b>（大王の裁定 2026-09-18・③）。
   *
   * <p>渡す前の門（{@link resolveCounterEntry}）だけ直すと、
   * 「押す前は判らない」が<b>「押した後は判らない」へ移る</b>だけになる ——
   * 帯は受付が生きている限り「進行中」と言い続け、iPad は消えている。</p>
   *
   * <p>⚠️ <b>走っている間だけ</b>言う。中断中の iPad は元から空いているし、
   * 終わった受付に iPad の生死は関係ない。</p>
   *
   * <p>⚠️ <b>欄が来ていなければ言わない</b>（{@code deviceOnline === false} で厳密に見る）。
   * 知らない値で毎日吠えると、本当に落ちた日の警告が埋もれる
   * ——{@code counterSoundNotArmed} と同じ規律。</p>
   */
  deviceOffline: boolean;
  /**
   * 🔴 <b>その iPad はまだ音を出せない</b>（大王 2026-09-20 実機）。
   *
   * <p>iOS は人が一度画面に触れるまで鳴らせない。触れていない iPad は客が来ても
   * <b>一声も鳴らない</b>のに、客にも係員にも何も見えない —— 大王の柜台で実際にそうなった
   * （「没听到」）。状態は iPad が輪詢で名乗っていたが、<b>設定→受付平板の頁でしか
   * 読まれていなかった</b>＝ 商売中に誰も見ない場所（`last-hop-never-connected`）。</p>
   *
   * <p>⚠️ <b>欄が来ていなければ言わない</b>（`=== false` で厳密に見る）。
   * 知らない値で毎日吠えると、本当の日の警告が埋もれる —— `deviceOffline` と同じ規律。</p>
   *
   * <p>⚠️ 落ちている端末には言わない —— そちらが先に直すべきことで、
   * 2 つ並べると係員はどちらを先にやればよいか判らない。</p>
   */
  deviceSoundOff: boolean;
}

const STEP_KEY: Record<CounterStep, TranslationKey> = {
  IDENTITY: 'counterStrip.step.IDENTITY',
  PROFILE: 'counterStrip.step.PROFILE',
  DETAILS: 'counterStrip.step.DETAILS',
  SIGNATURE: 'counterStrip.step.SIGNATURE',
  DONE: 'counterStrip.step.DONE',
};

/** いま客がどの段に居るか（進行中だけ出す。中身は出さない）。 */
export function counterStepKey(step?: CounterStep | null): TranslationKey | null {
  if (!step) return null;
  return STEP_KEY[step] ?? null;
}

/**
 * 帯に何を出し、何を押せるか。
 *
 * <p>🔴 <b>`SUSPENDED` と `CANCELLED` で出す言葉を変える</b>（裁定 62-5a）。
 * 中断は「内容は残っています」、取消は「取り消しました」。
 * 同じ言葉にすると、操作員が中断のつもりで取消を押した日に気づけない。</p>
 */
export function resolveCounterStripFace(session: CounterSession | null): CounterStripFace | null {
  if (!session) return null;
  const face = stripFaceOf(session);
  return {
    ...face,
    // 「走っている」は tone が名乗っている。status を並べ直すと、既定の枝
    //（知らない状態）を足したときにここだけ取り残される
    deviceOffline: face.tone === 'running' && session.deviceOnline === false,
    deviceSoundOff: face.tone === 'running'
      && session.deviceOnline !== false          // 落ちている端末には言わない（先に直すのはそちら）
      && session.deviceSoundArmed === false,
  };
}

function stripFaceOf(session: CounterSession): Omit<CounterStripFace, 'deviceOffline' | 'deviceSoundOff'> {
  const status: CounterStatus = session.status ?? 'PENDING';

  switch (status) {
    case 'PENDING':
    case 'IN_PROGRESS':
      return {
        tone: 'running',
        /* 🔴 署名が届いたら帯の言葉も変える（2026-09-20 の並べ替え）。段が
           <b>署名 → 明細</b>になったので、客が明細を見ている間ずっと IN_PROGRESS が続く。
           「お客様が入力しています」のままだと、操作員は<b>もう受け取れる</b>ことに気づけない。 */
        // 署名で自動収下した後は、受付条は「已收下」と言う（大王 2026-10-07 Q-20261007-15）。客の明細確認はまだ続いている
        titleKey: session.collectedAt ? 'counterStrip.collectedWaitingDetails'
          : session.signedAt ? 'counterStrip.signedWaitingDetails' : 'counterStrip.waiting',
        // 走っている間だけ中断できる（裁定 62-5a: 客が車のナンバーを見に出たとき）
        canSuspend: true,
        canResume: false,
        canCancel: true,
        /* 🔴 <b>署名が届いていれば受け取れる</b>（大王裁定 2026-09-20「签名一到就允许收下」）。
           明細を送るのは係員なので、送られないまま客が帰ると COMPLETED は永久に来ない ——
           その単は受け取れず、証件の写しも署名も伝票へ移らない。後端の門も同じ形。 */
        canCollect: Boolean(session.signedAt) && !session.collectedAt,
        canPushDetails: true,
        canDismiss: false,
      };
    case 'SUSPENDED':
      return {
        tone: 'paused',
        titleKey: 'counterStrip.suspended',
        canSuspend: false,
        canResume: true,
        canCancel: true,
        canCollect: false,
        canPushDetails: false,
        canDismiss: false,
      };
    case 'COMPLETED':
      return {
        // 🔴 受け取るまでは終わっていない。`collected_at` が入って初めて畳める
        tone: session.collectedAt ? 'ended' : 'ready',
        titleKey: session.collectedAt ? 'counterStrip.collected' : 'counterStrip.submitted',
        canSuspend: false,
        canResume: false,
        canCancel: false,
        canCollect: !session.collectedAt,
        /* 🔴 客が確認した後も、明細を直したら送り直せる（大王 2026-09-27「客人确认的金额必须和最终金额一致」）。
           送り直すと後端が受付を開き直し、客に新しい合計で確認し直してもらう。出納帳へ記入（売りは印刷）した後は
           後端が理由を言って断る —— ここで隠すと、門が「明細を送る」を案内しても押す所が無い */
        canPushDetails: true,
        canDismiss: Boolean(session.collectedAt),
      };
    case 'CANCELLED':
      return {
        tone: 'ended',
        // 客が「違う」と答えた取消と、操作員が押した取消を言い分ける ——
        // 前者は候補の選び直しへ戻る合図（裁定 28-2）、後者はただの取りやめ
        titleKey: session.cancelReason === 'NOT_ME'
          ? 'counterStrip.rejected'
          : 'counterStrip.cancelled',
        canSuspend: false,
        canResume: false,
        canCancel: false,
        canCollect: false,
        canPushDetails: false,
        canDismiss: true,
      };
    case 'EXPIRED':
      return {
        tone: 'ended',
        titleKey: session.mode === 'SALE' && session.step === 'DONE' && session.cancelReason === 'SALE_PRINTED'
          ? 'counterStrip.salePrinted' : 'counterStrip.expired',
        canSuspend: false,
        canResume: false,
        canCancel: false,
        canCollect: false,
        canPushDetails: false,
        canDismiss: true,
      };
    default:
      // 知らない状態でも帯は消さない —— 消すと進行中の受付が画面から到達不能になる
      return {
        tone: 'running',
        titleKey: 'counterStrip.waiting',
        canSuspend: true,
        canResume: false,
        canCancel: true,
        canCollect: false,
        canPushDetails: true,
        canDismiss: false,
      };
  }
}

/**
 * 「このお客様を iPad へ」の釦の面（伝票画面の主動線）。
 *
 * <h2>🔴 毎単押す（大王の裁定 2026-09-17）</h2>
 *
 * <p>原文「每单都传，不然我怎么让客户签字呢? 每一单都要签字，每一单必传」——
 * 署名は伝票 1 枚ごとの要件なので、この釦は<b>開単の本流</b>であって
 * 証件の小札の ▾ に畳む脇道ではない。2026-09-15 の「便 2 では主役にしない」は
 * この裁定で置き換わった。</p>
 *
 * <p>押せないときも<b>消さずに理由を出す</b>（`guard-must-offer-an-exit`）——
 * 消すと「この画面にはその機能が無い」に見え、設定しに行く道が閉じる。</p>
 *
 * <p>🔴 <b>顧客が決まっていなくても押せる</b>（裁定 2026-09-17）。柜台の現実は
 * 「車号の尾番だけ見えて、人はまだ判らない」なので、<b>車号だけで渡せる</b>ことが
 * 一番要る場面。相手が決まっていれば iPad はその客の確認画面から、
 * 決まっていなければ新規/常連の分岐画面から始まる —— <b>釦は 1 つのまま</b>。</p>
 *
 * <h2>🔴 釦の字は宛先を名乗らない（大王の裁定 2026-09-18・案 A）</h2>
 *
 * <p>以前は顧客が決まると「{who} 様を iPad へ」と名乗っていたが、<b>釦の幅が
 * 客ごとに変わる</b>（「（株）〇〇〇〇金属工業」で 300px 超へ伸び、`max-w` と
 * `truncate` で押さえていた）。伝票 1 枚ごとに識別行の列割りが組み直され、
 * 大王の指摘「破坏了整个页面的美感」の直接の原因になっていた。</p>
 *
 * <p>だから<b>字は常に `counterHandoff.send` で固定</b>し、宛先は
 * {@code hintKey}（title = マウスを載せたときの説明）で名乗る。
 * 名乗りが消えたのではなく、<b>幅を変えない場所へ移した</b>。</p>
 */
/**
 * 後端 {@code CounterSessionService.DeviceReadiness} の写し。
 *
 * <p>⚠️ <b>語を後端と 1 対 1 に保つ</b>。日本語の文面で分岐すると三言語化で壊れるので、
 * 画面はこの語だけを見る（`merging-two-judgments-drops-vocabulary`）。</p>
 */
export type CounterDeviceReadiness = 'READY' | 'UNKNOWN' | 'REVOKED' | 'EXPIRED' | 'OFFLINE';

/**
 * 渡せない理由 → 説明の鍵。
 *
 * <p>🔴 <b>釦の字（labelKey）はここでは変えない。</b> 字が状態で伸び縮みすると
 * 識別行の列割りが伝票 1 枚ごとに組み直され、大王が 2026-09-18 に差し戻した
 * 「破坏了整个页面的美感」が再発する（案 A）。理由は title（説明）だけが言う。</p>
 *
 * <p>{@code UNKNOWN}（端末が選ばれていない／登録簿に無い）は、操作員から見て
 * 「設定 → 受付端末 へ行く」という<b>既存の出口と同じ</b>なので鍵を使い回す。</p>
 */
const OFFLINE_HINTS: Record<CounterDeviceReadiness, TranslationKey | null> = {
  READY: null,
  OFFLINE: 'counterHandoff.offlineHint',
  REVOKED: 'counterHandoff.revokedHint',
  EXPIRED: 'counterHandoff.expiredHint',
  UNKNOWN: 'idDoc.action.counterSessionNoDevice',
};

/**
 * 伝票が<b>済んだ</b>か（印刷済・記入済・売鉄済・作廃）—— 受付条の「iPad へ渡す」「身分証が出せない」「閉じる」が
 * <b>同じ答え</b>を見るための 1 本（BOARD #40・Q-20260926-01/02/07・大王 2026-09-26）。
 *
 * <p>判断そのものは伝票の鍵（{@link isLockedVisualState}）と同じ。<b>保存しただけ（SAVED）は済んでいない</b> ——
 * 保存が先で iPad へ渡すのが後という順は日常にある（収下と保存はどちらが先でもよい・2026-09-18）。</p>
 */
export function counterSlipFinished(state: TabVisualState): boolean {
  return isLockedVisualState(state);
}

/**
 * 受付条の操作のうち、伝票が済んだら<b>引っ込める</b>もの（BOARD #40）。
 *
 * <p>「閉じる」は伝票が済めば要らない（大王「都记入済了」）。「身分証が出せない」は客がまだ証件を
 * 出せていないときに選ぶ道で、済んだ伝票では意味が無い。<b>消す</b>のは、済んだ後に押す理由が無いから
 * （「iPad へ渡す」は灰色にして理由を言う —— あちらは新しい客へ渡す入口なので、消すと機能が無いように見える）。</p>
 */
export function counterStripActions(input: {
  canDismiss: boolean;
  idExitAvailable: boolean;
  slipFinished: boolean;
  /** 受付の状態。渡さなければ従来どおり（伝票が済んだかだけで決める） */
  status?: string | null;
  cancelReason?: string | null;
  /** 受け取り済み（COMPLETED で collected_at が入っている） */
  collected?: boolean;
}): { showDismiss: boolean; showIdExit: boolean } {
  // 🔴 終わった受付（取消・期限切れ・受け取り済み）に「身分証が出せない」を残さない（大王 Q-20261006-08「业务上不需要」）。
  //    例外: 客が iPad で「私ではありません」と答えた取消（NOT_ME・裁定 28-2）は候補の選び直しへ戻る合図なので出口を残す
  const endedForGood = input.status === 'EXPIRED'
    || (input.status === 'CANCELLED' && input.cancelReason !== 'NOT_ME')
    || (input.status === 'COMPLETED' && input.collected === true);
  return {
    showDismiss: input.canDismiss && !input.slipFinished,
    showIdExit: input.idExitAvailable && !input.slipFinished && !endedForGood,
  };
}

/** 「今日の受付」（営業開始・つながった平板・テストのコード）の頁 */
export const COUNTER_TODAY_PATH = '/settings/counter-today';

export type CounterEntryInput = Parameters<typeof resolveCounterEntryBase>[0] & {
  /**
   * 送り先がテストの回の iPad（V123・{@code useCounterDeviceStore.dispatch.testMode}）。
   * 🔴 PC に何も出ないと、テスト開始を閉じ忘れた PC の本物の客がテストの iPad へ行き、印が付いて
   * 出納帳・税理士 CSV から消える（A の査読 #361）。釦と説明で名乗る
   */
  testMode?: boolean;
};

export function resolveCounterEntry(input: CounterEntryInput):
  { ready: boolean; hintKey: TranslationKey; labelKey: TranslationKey; exitTo?: string; testMode: boolean } {
  const base = resolveCounterEntryBase(input);
  const testMode = input.testMode === true && (input.deviceChosen || input.pickAvailable === true);
  return {
    ...base,
    testMode,
    hintKey: testMode && base.ready ? 'counterHandoff.testHint' : base.hintKey,
  };
}

function resolveCounterEntryBase(input: {
  /** この PC が使う iPad が選ばれているか（今日の回から決まる送り先） */
  deviceChosen: boolean;
  /**
   * 選んでいないが、選ぶ枠に並ぶ平板が居る（大王 2026-10-19 草稿 v1）。押せる ——
   * 押すと「どの端末へ送りますか？」が出る（{@code ensureDispatchReady}）。PC は自分では選ばない
   */
  pickAvailable?: boolean;
  /**
   * 🔴 営業中なのにつながっている OCR 端末が 0 台（{@code noConnectedOcrTerminal}・大王 2026-10-20 ④）。
   * 押せる —— 押すと送らずに、つなぎ方と今日のコードの枠が出る。つながれば枠から渡せる。
   * 灰色にして「今日の受付」へ飛ばさない（黄色の帯と同じ案内をその場で出す）
   */
  noTerminal?: boolean;
  /**
   * この伝票が済んだ（{@link counterSlipFinished}）。済んだ伝票を iPad へ渡しても署名は書き直せない
   * （印刷後の重签は禁止・2026-09-26）ので、灰色にして理由を言う（消さない）。
   */
  slipFinished?: boolean;
  /**
   * 顧客が選ばれている（名前が確定している）。決まっていれば<b>説明</b>が宛先を名乗る
   * （釦の字は固定。上の「案 A」の節を見よ）。
   *
   * <p>🔴 <b>車号も名前も要らない</b>（大王 2026-09-26・Q-20260926-09 問答卡 ①）。以前は
   * 「車号か名前が入っている」を押せる条件にしていたが、車号が見えない客もいる。空の伝票でも渡し、
   * 客が 4 項を iPad で入れる。老客は証件（生年月日＋あいまい一致）で認人される。</p>
   */
  customerChosen?: boolean;
  /** いまこの伝票の受付が走っている。二重に開かない（後端は 409） */
  active?: boolean;
  /**
   * 送り先の iPad が<b>いま</b>どういう状態か（後端 {@code GET /counter/device-state}）。
   *
   * <p>🔴 <b>{@code undefined} / {@code null} は「まだ判らない」で、押せる側に倒す。</b>
   * 問い合わせる前・問い合わせが落ちた時に釦が灰色になると、
   * 「iPad は目の前で動いているのに渡せない」という<b>直しようのない状態</b>になる。
   * 最終判断は後端が持っている（離線なら 409 で断る）ので、ここで塞ぐ必要は無い。</p>
   */
  deviceReadiness?: CounterDeviceReadiness | null;
}): { ready: boolean; hintKey: TranslationKey; labelKey: TranslationKey; exitTo?: string } {
  // 走っている間は宛先を名乗らない（帯が名乗っている）。「送る」を押し続けさせない
  if (input.active) {
    return {
      ready: false,
      hintKey: 'counterHandoff.activeHint',
      labelKey: 'counterHandoff.active',
    };
  }
  // 字は常に固定（幅を客ごとに変えない）。名乗るのは説明のほう
  const labelKey: TranslationKey = 'counterHandoff.send';
  if (input.slipFinished) {
    return { ready: false, hintKey: 'counterHandoff.slipFinishedHint', labelKey };
  }
  if (input.noTerminal) {
    return { ready: true, hintKey: 'counterHandoff.noTerminalHint', labelKey };
  }
  if (!input.deviceChosen && input.pickAvailable) {
    // 選ぶのは操作員。端末の状態は選んだ後に後端が見る（離線なら 409）
    return { ready: true, hintKey: 'counterHandoff.pickHint', labelKey };
  }
  if (!input.deviceChosen) {
    // 今日の受付が始まっていない（V123）。押すと「今日の受付」へ —— 灰色のまま詰ませない（草稿 G）
    return { ready: false, hintKey: 'idDoc.action.counterSessionNoDevice', labelKey, exitTo: COUNTER_TODAY_PATH };
  }
  // ⚠️ 灰色にするだけで<b>消さない</b>（`guard-must-offer-an-exit`）——
  //    消すと「この画面にその機能は無い」に見え、直しに行く道ごと閉じる。
  const offlineHint = OFFLINE_HINTS[input.deviceReadiness ?? 'READY'];
  if (offlineHint) {
    return { ready: false, hintKey: offlineHint, labelKey };
  }
  return {
    ready: true,
    // 相手が決まっていれば説明が宛先を名乗る（誰へ渡すのかを取り違えない）
    hintKey: input.customerChosen
      ? 'counterHandoff.sendNamedHint'
      : 'idDoc.action.counterSessionHint',
    labelKey,
  };
}

/* ══════════════════ 「明細を送る」の門（⑥・大王の指摘 2026-09-17） ══════════════════ */

/** 送る前に揃っていてほしい材料。<b>1 行でも「完全な行」が要る</b>。 */
export interface CounterPushDetailsInput {
  /** 伝票の車号 */
  plateNo?: string | null;
  /** 伝票の顧客名 */
  customerName?: string | null;
  /**
   * 伝票の明細行。
   *
   * <p>⚠️ 金額は<b>文字列</b>で持たれている（`SlipFormItem.amount: string`）。
   * 空行は `''`。`amount != null` で判定すると<b>空行も「金額あり」になる</b>ので、
   * 数として読めるかで見る（負の金額＝調整行も通る）。</p>
   */
  items?: ReadonlyArray<{ productName?: string | null; amount?: string | number | null }> | null;
}

export interface CounterPushDetailsGate {
  ready: boolean;
  /**
   * 押せない理由。<b>必ず「どうすれば押せるか」まで言う</b>
   * （`guard-must-offer-an-exit` / §0.0: 灰色にして黙るのは禁止）。
   */
  reasonKey: TranslationKey | null;
}

/**
 * 「明細を送る」を押してよいか（大王の指摘 2026-09-17:
 * 「必须满足一定条件、比如至少有车号、客户姓名、明细处至少有一行完整数据才让点击」）。
 *
 * <h2>🔴 空の明細を客の前に出さない</h2>
 *
 * <p>それまでは走っている受付なら<b>いつでも</b>押せた。打ち始める前に押すと、
 * 客の iPad には「お取引の内容 / 全 0 件」——つまり<b>0 円で終わった伝票</b>が出る。
 * `DetailsFace` は明細が 0 件なら「係員が入力しています」へ倒すので白画面にはならないが、
 * <b>客を「待て」の画面に置いたまま操作員が打ち始める</b>ことになり、
 * 裁定 12（署名の前に金額を確かめる）の前提である「確かめる物が在る」が崩れる。</p>
 *
 * <h2>「完全な行」の定義</h2>
 *
 * <p><b>品名が入っていて、金額が出ている行</b>。金額は正味重量 × 単価から出るので、
 * 金額が在る＝重量も単価も入っている。⚠️ <b>重量を条件に足さない</b> ——
 * 調整行（運賃・ダスト費の控除）は重量が 0 で金額だけが在る正規の行で、
 * 重量を要求すると調整行しか無い伝票が永久に送れなくなる。</p>
 *
 * <p>⚠️ 理由は<b>客の側から見て直しやすい順</b>に返す（車号 → 名前 → 明細）。
 * 操作員が上から埋めていく順でもある。</p>
 */
export function resolveCounterPushDetails(input: CounterPushDetailsInput): CounterPushDetailsGate {
  /* 🔴 車号・客名は条件にしない（大王 2026-09-27「先填客户姓名就能发送没有意义」・09-26 裁定: 客は証件で決まり、
     開単で客を選ばないのが既定）。要るのは「見せる明細が在る」ことだけ */
  const complete = (input.items ?? []).some(
    (it) => (it.productName ?? '').trim() !== '' && hasAmount(it.amount)
  );
  if (!complete) return { ready: false, reasonKey: 'counterStrip.pushGate.noItems' };

  return { ready: true, reasonKey: null };
}

/** 金額が「出ている」か。空文字・空白・数として読めない値は出ていない。0 と負数は出ている。 */
function hasAmount(amount: string | number | null | undefined): boolean {
  if (amount == null) return false;
  if (typeof amount === 'number') return Number.isFinite(amount);
  const trimmed = amount.trim();
  if (trimmed === '') return false;
  return Number.isFinite(Number(trimmed));
}

/* ══════════════════ その受付は<b>まだ持っている</b>か（大王の指摘 2026-09-19） ══════════════════ */

/**
 * この受付はまだ iPad を占めているか。占めていなければ、次の 1 単を渡してよい。
 *
 * <p>🔴 <b>本番で踏んだ</b>（大王 2026-09-19）:「点击取消以后我就没办法再上传了」。
 * 「渡す」釦は {@code counterSession != null} で灰色にしていたので、<b>作廃した受付でも
 * 状態に残っている限り永久に灰色</b>のままだった。しかも説明は
 * 「要换人请先按下面的『暂停』或『取消并作废』」—— 操作員が<b>いま押したばかりの事</b>を
 * もう一度やれと言っていた（`degrade-silently-is-a-lie-on-screen` と
 * `guard-must-offer-an-exit` が同時に起きた形）。</p>
 *
 * <p>出口は在った（作廃した受付条は × で畳める）が、<b>誰もそれが出口だと判らない</b>。
 * 判断を「状態が在るか」から「<b>まだ生きているか</b>」へ直す。</p>
 *
 * <p>生きている＝次を渡してはいけない:</p>
 * <ul>
 *   <li>{@code PENDING} / {@code IN_PROGRESS} —— 客がいま触っている</li>
 *   <li>{@code SUSPENDED} —— 中断しただけ。再開すれば続きから戻る</li>
 *   <li>{@code COMPLETED} で<b>まだ受け取っていない</b> —— 客は送り返したのに
 *       操作員が「収下」を押していない。ここで次を渡すと<b>客の申告が捨てられる</b></li>
 * </ul>
 *
 * <p>終わっている＝次を渡してよい: {@code CANCELLED} / {@code EXPIRED} /
 * {@code COMPLETED} で受け取り済み。</p>
 *
 * <p>⚠️ {@code null}（受付がそもそも無い）は当然「生きていない」。
 * ⚠️ 知らない状態は<b>生きている側</b>へ倒す —— 取り違えたときに
 * 「勝手に次を渡して前の申告を捨てる」ほうが、「押せなくて人に聞く」より高くつく。</p>
 */
export function counterSessionHoldsDevice(
  session: Pick<CounterSession, 'status' | 'collectedAt'> | null | undefined
): boolean {
  if (!session) return false;
  /* 🔴 <b>受け取った受付は iPad を押さえない</b>（2026-09-20）。並べ替えで
     「署名は済んだが客が明細を見ないまま帰った」＝<b>IN_PROGRESS のまま収下</b>が
     普通に起こるようになった。status だけで見ると、その iPad は次の客に渡せず、
     操作員は<b>取消を押すしかない</b>（もう受け取ってあるのに「取消」と言わせるのは嘘）。
     収下＝操作員がその接客を引き取った、なのでここで手を離す。 */
  if (session.collectedAt) return false;
  switch (session.status) {
    case 'CANCELLED':
    case 'EXPIRED':
      return false;
    case 'COMPLETED':
      return true;   // 収下前（済みなら上で false）
    default:
      // PENDING / IN_PROGRESS / SUSPENDED / 未知
      return true;
  }
}

/**
 * 客が<b>まだ OCR の上に居る</b>か —— この伝票の「OCR へ渡す」を灰色にする判断（大王 2026-10-15）。
 *
 * <p>🔴 {@link counterSessionHoldsDevice} とは<b>別の問い</b>。あちらは「端末を次の客へ譲れるか」（後端
 * {@code liveSessionOn} と同じ口径・受け取った受付は押さえない）。署名が済むと PC は自動で受け取る
 * （Q-20261007-15）ので、あちらだけを見ると<b>客が OCR で明細を確かめている最中に</b>この伝票の釦が
 * 青く戻っていた（大王「客人还在 OCR 里，为什么能点」）。</p>
 *
 * <p>受け取っていても受付が {@code PENDING} / {@code IN_PROGRESS} のうちは客がまだ画面に居る。この伝票から
 * もう一度渡す理由は無い（同じ客の受付が二重になる）。次の客へは<b>別の伝票</b>から渡す —— そちらの釦は
 * この判断を見ないので、後端は従来どおり受け取り済みの受付を閉じて端末を空ける（BOARD #38）。営業は止めない。</p>
 */
export function counterSessionCustomerOnDevice(
  session: Pick<CounterSession, 'status' | 'collectedAt'> | null | undefined
): boolean {
  if (!session) return false;
  if (session.collectedAt && (session.status === 'PENDING' || session.status === 'IN_PROGRESS')) return true;
  return counterSessionHoldsDevice(session);
}

/* ══════════════ 署名が伝票へ届かないまま印刷されようとしている（大王 2026-09-19） ══════════════ */

/**
 * 客は署名したのに、その署名が<b>この伝票に載らない</b>状態か。
 *
 * <p>🔴 <b>生産で 10 件中 4 件がこれだった</b>（`customer-info-completion` 実測 2026-09-19。
 * `counter_sessions` と `counter_signatures` の両方から独立に同じ 4 件が出た）。
 * 四件とも 本人確認✗ → 情報確認✓ → 明細確認✓ → 署名✓ → <b>伝票なし</b>。
 * つまり<b>三連票の「ごサイン」枠が空で刷られ、客は確かに署名していた</b>。</p>
 *
 * <h2>なぜ起きるか</h2>
 *
 * <p>署名は伝票より<b>先</b>に済む。伝票と結ぶのは操作員が「収下」を押したとき
 * （{@code attachSlip}）で、これは<b>意図的</b> —— 受け取る前に結ぶと、操作員がまだ
 * 中身を見ていない申告が伝票の事実になる。</p>
 *
 * <p>問題は、操作員が伝票を保存しても<b>画面が何も言わない</b>こと。帯は
 * 「お客様が送信しました」としか出さず、<b>このまま刷ると署名欄が空で出る</b>とは言わない。
 * 機械は両方の事実（署名が在る・伝票が在る・まだ結んでいない）を持っているのに黙っている
 * （`degrade-silently-is-a-lie-on-screen`）。</p>
 *
 * <p>⚠️ <b>自動で結ばない。</b>直すのは「言わせる」ほう —— 出口（「収下」の釦）は
 * すぐ隣に在る（`guard-must-offer-an-exit`）。</p>
 *
 * @param savedSlipId この伝票タブが保存済みなら its id。まだ保存していなければ null
 */
export function counterSignatureStranded(
  session: Pick<CounterSession, 'status' | 'collectedAt' | 'signedAt'> & { mode?: 'SALE' | 'PURCHASE' } | null | undefined,
  savedSlipId: number | null | undefined
): boolean {
  if (!session || session.mode === 'SALE') return false;
  /* 🔴 <b>COMPLETED を待たない</b>（2026-09-20 の並べ替え）。署名は明細より<b>先</b>に
     済むようになったので、「客が明細を見ている最中に操作員が伝票を保存して刷る」が
     普通に起きる。COMPLETED を条件にしていると、その便でだけ警告が出ない ——
     いちばん起きやすい形で黙ることになる。 */
  if (session.collectedAt) return false;              // 受け取り済み＝結ばれている
  if (!session.signedAt) return false;                // 署名が無いなら失う物が無い
  // 伝票がまだ無いなら「これから保存する」だけ。失われるのは保存した後
  return savedSlipId != null && Number.isFinite(savedSlipId) && savedSlipId > 0;
}

/** 受付条の証件小図の出し方 */
export type CounterIdThumb = { kind: 'IMAGE'; intakeId: number } | { kind: 'NONE' };

/**
 * 受付の証件小図を出すか（大王 2026-09-26 10:5x 承認・草稿 A「只看正面就行」／いまは開単頁の顧客名の格に出す）。
 *
 * <p>出すのは<b>客が署名した後</b>（受け取った後も）から、取消・期限切れまで。操作員が目の前の客と見比べるため。
 * 🔴 以前は「受け取る」が押せる間だけだったが、#389 の自動受け取りでその窓がほぼ 0 になり、保存前に小図が消えた
 * （Q-20260927-14）。保存後は伝票が凍結した写しが継ぐ（{@link customerCellIdThumb}）。</p>
 *
 * @param savedSlipId いまのタブが開いている伝票（未保存なら null）。受付が別の伝票に結び付いていれば出さない
 * @returns null = 出さない。NONE = 証件を読ませていない（申告と署名で確認した客）
 */
export function counterIdThumb(session: CounterSession | null, sessionId: string,
  savedSlipId: number | null = null): CounterIdThumb | null {
  /* 🔴 手元の行が<b>いま帯が向いている受付のものか</b>を先に確かめる（2026-09-26 浏覧器実測）。
     受付条は sessionId が替わっても、次の行が届くまで前の受付の行で描き続ける（SlipForm は key を付けず
     同じ実例を使い回す）—— その間に小図を出すと<b>前の客の証件</b>が次の客の帯に出る。 */
  if (!session || session.id !== sessionId || session.mode === 'SALE') return null;
  /* 🔴 「受け取る」が押せる間（canCollect）だけに絞らない（Q-20260927-14・大王 2026-09-27）。#389 で客が確認し終えると
     自動で受け取るので、その窓はほぼ 0 —— 受け取った直後・伝票を保存する前（操作員が真人と見比べたい時）に小図が消えていた。
     客が署名した後（受け取った後も）から、取消・期限切れまで出す。保存後は伝票が凍結した写し（customerCellIdThumb の第 2 の来源）が継ぐ */
  if (session.status === 'CANCELLED' || session.status === 'EXPIRED') return null;
  /* 🔴 受付が<b>別の伝票</b>に結び付いていれば出さない（A の査読 #416）。「新規」は同じタブ id を使い回して SlipForm を
     作り直さないので、前の客の受付（受け取り済み・伝票に結び付いた）が帯の状態に残る —— 出すと次の客の格に前の客の証件が並ぶ。
     まだ結び付いていない受付（受け取った直後・保存前）はこのタブの伝票になる物なので出す */
  if (session.slipId != null && session.slipId !== savedSlipId) return null;
  const signed = Boolean(session.signedAt) || Boolean(session.collectedAt) || session.status === 'COMPLETED';
  if (!signed) return null;
  return session.intakeId != null ? { kind: 'IMAGE', intakeId: session.intakeId } : { kind: 'NONE' };
}

/**
 * 開単頁の顧客名の格に出す証件の小図（大王 2026-09-27 草稿 push-details ④・受付条から移した）。
 * <ul>
 *   <li>受付中は {@link counterIdThumb} の答えのまま（受付が替わった直後に前の客の証件を出さない守りもそこ）。
 *       証件を読ませなかった受付は「証件なし」（申告と署名で確認）</li>
 *   <li>受付が無い・終わった後は、<b>伝票が法定台帳に凍結した写し</b> —— 印刷・記入の後も、タブを閉じて取引履歴から
 *       開き直しても同じ写しが出る</li>
 *   <li>どちらも無い（証件なしの客・Excel 由来）は何も出さない（空の枠を残さない）</li>
 * </ul>
 */
export function customerCellIdThumb(sessionThumb: CounterIdThumb | null, slipIntakeId: number | null): CounterIdThumb | null {
  if (sessionThumb) return sessionThumb;
  return slipIntakeId != null ? { kind: 'IMAGE', intakeId: slipIntakeId } : null;
}

/* ══════════════════ 「明細を送る」を目立たせる（Q-20260926-21・大王 2026-09-26 20:xx 問答卡） ══════════════════ */

/** 客が iPad の明細の頁へ入ってから、これだけ送られなければ「待っています」へ上げる */
export const PUSH_DETAILS_WAIT_MS = 15_000;

/**
 * 「明細を送る」釦の見せ方。<b>送るのは操作員</b>（自動送信・入力中の実時間同期はしない —— 大王が排除）。
 * <ul>
 *   <li>{@code blocked} … まだ送れない（従来の灰色＋理由）</li>
 *   <li>{@code ready} … 送れるのに、いまの明細を送っていない（塗りの青）</li>
 *   <li>{@code waiting} … 客が明細の頁で {@link PUSH_DETAILS_WAIT_MS} 以上待っている（光の輪＋待ち時間・入った瞬間に「チン」1 回）</li>
 *   <li>{@code sent} … いまの明細は送ってある（押せない「✓ 送信済み」）</li>
 *   <li>{@code confirmed} … 客自身が同じ版・同じ額を確認した（緑の確認済み表示）</li>
 *   <li>{@code changed} … 送った後に明細を直した（橙の「もう一度送る」・客は旧い金額を見ている）</li>
 * </ul>
 * @param sentRevision 最後に送った明細の印（送っていなければ null）
 * @param currentRevision いまの明細の印（送る中身と同じ物から作る）
 * @param customerOnDetailsSince 客が明細の頁へ入った時刻（ms・頁に居なければ null）
 */
export function pushDetailsEmphasis(input: {
  gateReady: boolean;
  sentRevision: string | null;
  customerConfirmedRevision?: string | null;
  currentRevision: string;
  customerOnDetailsSince: number | null;
  now: number;
}): { state: 'blocked' | 'ready' | 'waiting' | 'sent' | 'confirmed' | 'changed'; waitedMs: number } {
  const waitedMs = input.customerOnDetailsSince == null ? 0 : Math.max(0, input.now - input.customerOnDetailsSince);
  if (!input.gateReady) return { state: 'blocked', waitedMs };
  if (input.customerConfirmedRevision && input.customerConfirmedRevision === input.currentRevision
    && input.sentRevision === input.currentRevision) return { state: 'confirmed', waitedMs };
  if (input.sentRevision != null && input.sentRevision === input.currentRevision) return { state: 'sent', waitedMs };
  // 送った後に明細を直した —— 客は旧い金額を見ている。橙の「もう一度送る」（大王 2026-09-27 問答卡）
  if (input.sentRevision != null && input.sentRevision !== '') return { state: 'changed', waitedMs };
  if (input.customerOnDetailsSince != null && waitedMs >= PUSH_DETAILS_WAIT_MS) return { state: 'waiting', waitedMs };
  return { state: 'ready', waitedMs };
}

/**
 * 2.5 秒ごとに読み直す客の確認（details-receipt）が、前に読んだものと<b>中身まで同じ</b>か（性能体検 #2・2026-11-18）。
 * 同じなら前のオブジェクトを使い続け、SlipForm を描き直さない。
 * ⚠️ slipId と rev だけで比べない —— 客が確認した瞬間は rev が同じまま status・detailsConfirmedAt・confirmedRev だけが変わる。
 * 応答は小さい（明細の印と合計だけ）ので中身を丸ごと比べる。
 */
export function sameDetailsReceipt(prev: unknown, next: unknown): boolean {
  if (prev === next) return true;
  if (prev == null || next == null) return false;
  try {
    return JSON.stringify(prev) === JSON.stringify(next);
  } catch {
    return false;
  }
}

/** 客自身が確認した現在の版だけを返す。口頭確認・過去の確認・再確認中を混同しない。 */
export function customerConfirmedDetailsRevision(session: CounterSession | null): string | null {
  if (session?.mode === 'SALE') return null;
  const details = session?.details;
  if (session?.status !== 'COMPLETED' || !session.detailsConfirmedAt || !details?.rev
    || details.confirmedRev !== details.rev || !Number.isFinite(details.total)
    || details.confirmedTotal !== details.total) return null;
  return details.rev;
}

/**
 * 🔴 受付（買取）の伝票を「いま刷ってよい」明細の版（大王 2026-11-24 問答卡・刷る時機を後台で選ぶ）。
 * 自動印刷・青い「印刷してください」・未保存の準備は全部ここを読む（判断はこの 1 か所）。販売は確認と署名が 1 手なので
 * `printCue.ts` の `saleConfirmedDetailsRevision` を読む（両方をまとめて読む口は `confirmedDetailsRevision`）。
 *
 * <ul>
 *   <li>客が確認済みの版はどの档でも刷ってよい（{@link customerConfirmedDetailsRevision}）</li>
 *   <li>'SIGNED' の档だけ: 署名が済み・今の明細（rev・合計）を iPad へ送ってあれば、確認の前でもその版</li>
 *   <li>客が一度でも確認した後に送り直した版は、確認し直すまで刷らない —— 後端の印刷の門
 *       （`CounterDetailsConfirm.block`：確認した版と今の版・合計が違えば止める）と同じ線。ここだけ先へ進むと
 *       押しても後端に断られる</li>
 *   <li>販売はここでは null（档に左右されない）。档が欠けていれば CONFIRMED として読む</li>
 * </ul>
 */
export function counterPrintReadyRevision(session: Pick<CounterSession, 'mode' | 'status' | 'details' | 'detailsConfirmedAt'>
  & Partial<Pick<CounterSession, 'signedAt' | 'printTrigger'>> | null | undefined): string | null {
  if (!session || session.mode === 'SALE') return null;
  const confirmed = customerConfirmedDetailsRevision(session as CounterSession);
  if (confirmed) return confirmed;
  if (session.printTrigger !== 'SIGNED') return null;
  const d = session.details;
  if ((session.status !== 'IN_PROGRESS' && session.status !== 'COMPLETED') || !session.signedAt
    || !d?.rev || !Number.isFinite(d.total)) return null;
  if (d.confirmedRev && (d.confirmedRev !== d.rev || d.confirmedTotal !== d.total)) return null;
  return d.rev;
}

/**
 * 最後に送った明細の印。<b>後端が控えた {@code session.details.rev} を先に読む</b> —— 頁を読み直しても・別の PC でも
 * 「送信済み」を失わない（#384）。後端がまだ返していない一瞬だけ、この画面で送った印を使う。
 * 印の式は送る側と同じ {@code counterDetailsRevision} の 1 本だけ（逐字で比べる）。
 */
export function sentDetailsRevision(session: { details?: { rev?: string; withdrawnRev?: string } } | null | undefined,
  sentHere: string | null): string | null {
  const rev = session?.details?.rev;
  if (rev != null && rev !== '') return rev;
  // 撤回した版を「送信済み」と言わない（別の PC が撤回した時、この画面の印が残っていても）
  if (sentHere != null && sentHere === session?.details?.withdrawnRev) return null;
  return sentHere;
}

/**
 * 明細の撤回を出してよいか（大王 2026-11-25 問答卡「D 确认前随时撤回（推荐）」）。
 * 送ってあり・客がその版をまだ確定していない・受付が生きている間だけ。後端 `withdrawDetails` が断る線と同じ
 * （確定済み・未送信は 409）。買取・販売・新規・熟客・法人で分けない。
 */
export function canWithdrawCounterDetails(session: Pick<CounterSession, 'status'> & { details?: CounterSession['details'] }
  | null | undefined): boolean {
  if (!session || (session.status !== 'PENDING' && session.status !== 'IN_PROGRESS')) return false;
  const d = session.details;
  if (!d?.rev) return false;
  return !(d.confirmedRev === d.rev && (d.confirmedTotal == null || d.confirmedTotal === d.total));
}

/**
 * 先に刷った紙がもう今の明細ではない（撤回した・直して送り直した）か。真なら印刷の上の 1 行で「前の紙は破棄」を言う
 * （D 稿 CgHQss8S ④）。後端が控えた版（printedRev）から読むので、読み直しても・別の PC でも消えない。
 * 送り直した版を刷り直すと printedRev が新しい版になり、自然に消える。
 */
export function counterPrintedPaperStale(details: CounterSession['details'] | null | undefined): boolean {
  const printed = details?.printedRev;
  if (!printed) return false;
  // 撤回中、または口頭の確認で撤回を終えた（送った版が無い）。どちらも先の紙は旧い明細 —— 刷り直すと後端が printedRev を消す
  return Boolean(details?.withdrawnRev) || details?.rev !== printed;
}

/** 「0:25」形式（客の待ち時間） */
export function formatWaited(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * 客が明細を確認した時刻「HH:MM」（釦の 2 段目「10:05 確認済み」）。後端は時区なしの日本時刻で返すのでその字を読む。
 * 時区つきなら東京時刻へ直す。読めなければ null（時刻を作らない）。
 */
export function confirmedClock(at: string | null | undefined): string | null {
  if (!at) return null;
  const local = /^\d{4}-\d{2}-\d{2}[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(at);
  if (local) return `${local[1]}:${local[2]}`;
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleTimeString('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hour12: false });
}

/* ══════════════════ OCR 平板 v3.2 T3a: 帯の知らせ（草稿 第六節 PC 受付条） ══════════════════ */

/**
 * 帯に一行で出す知らせ。<b>光標を奪わない・自動で跳ばない・印刷を止めない</b>（草稿の共通規則）。
 * 押せば既存の道へ（⑤＝操作員が手で入力する道／⑥＝顧客マスタへの明示登録）。客が署名した申告は書き換えない。
 *
 * - `NAME_PENDING`（⑤）: 証件なしで客が書く道・名前がまだ空・未署名 —— 書けない客は口で言うので、操作員がいつでも代わる
 * - `ADDRESS_WRITTEN`（⑥）: 個人・客が平板で書いた住所・主档に住所が無い —— 書くなら操作員が明示で（10-10 裁定 1b）
 */
export type CounterStripNotice =
  | { kind: 'NAME_PENDING' }
  /** B2: 銅なし・1 万円未満で証件を読まない便（氏名と署名だけ）。知らせるだけ */
  | { kind: 'NAME_SIGN_ONLY' }
  | { kind: 'ADDRESS_WRITTEN'; address: string }
  /** ② 客が「私ではありません」を押した（受付は終了・読み取り結果は PC に残る）。name＝平板が見せていた名前 */
  | { kind: 'NOT_ME'; name: string }
  /** ④ 客が住所・電話を「とばした」（申告の skipped 印・欄が空）。押せば客户资料弹窗（大王 10-08 ⑦） */
  | { kind: 'SKIPPED'; fields: ('address' | 'phone')[] }
  /**
   * 🔴 本人確認が要る便で、平板の確認頁の電話・住所がまだ空（大王 2026-10-11: 客はとばせない）。
   * 客が本当に持っていないときだけ、操作員が「電話なし／住所なし」で放行する（PC の 1 押し・誰がいつを控える）
   */
  | { kind: 'CONTACT_PENDING'; fields: ('phone' | 'address')[] }
  /** 放行済み（誰が）。その欄がまだ空のときだけ（客が後で書いたら申告に放行は写らないので言わない）。印刷は止めない */
  | { kind: 'CONTACT_RELEASED'; fields: ('phone' | 'address')[]; by: string }
  /**
   * 🔴 本人確認が要る便で、客が書いた全名が証件の読みと別人に見えて平板が止まっている（OCR の読み違い・本番「ムヒ」）。
   * 操作員が証明書の実物を見て、この氏名（name＝申告の氏名）が同じなら「証明書と同じ」を押す（誰がいつをサーバーが控える）
   */
  | { kind: 'NAME_NOT_ID'; name: string }
  /** 申告の氏名は操作員が証明書と目視で同じと確かめた（誰が）。申告を書き換えたら言わない */
  | { kind: 'NAME_EYE_CHECKED'; by: string }
  /**
   * ③ T3b: 客が平板で「証明書がない」を押した（証件が読めない／時間切れの頁）。客は道を選ばない ——
   * 押せば今までの 4 つの道の窓（客が書く／代わりに打つ／PC で読む／読み直す）を操作員が開く（裁定 09-18「控制权在操作员」）
   */
  | { kind: 'ID_EXIT_REQUESTED' }
  /**
   * 🔴 署名後に客が資料を直し、前の署名が無効になった。いま客は平板でもう一度署名している（D 草稿 ①・2026-10-15）。
   * 知らせるだけ —— 印刷は止めない（署名なしの印刷は従来の「署名なしで強制印刷」の規則のまま）
   */
  | { kind: 'RESIGNING' }
  /** 客が iPad で「番号が違います」と答えた（屋号 PR-B2）。この伝票は番号なしで印刷される —— 知らせるだけ・何も止めない */
  | { kind: 'INVOICE_DENIED' };

export function counterStripNotices(session: CounterSession | null, context: {
  masterAddressBlank: boolean;
  /** ② 平板へ渡した名前（この伝票のお客様名）。🔴 PC の受付行は display を持たないので、display.name が無ければこれ */
  shownName?: string;
}): CounterStripNotice[] {
  if (!session) return [];
  const status = session.status ?? 'PENDING';
  const parse = (raw: string | null | undefined): Record<string, unknown> => {
    try { const v = raw ? JSON.parse(raw) : null; return v && typeof v === 'object' ? v as Record<string, unknown> : {}; } catch { return {}; }
  };
  const display = parse(session.displayJson);
  if (status === 'CANCELLED' && session.cancelReason === 'NOT_ME') {
    const shown = typeof display.name === 'string' && display.name.trim() !== '' ? display.name : (context.shownName ?? '');
    return [{ kind: 'NOT_ME', name: shown.trim() }];
  }
  if (status === 'CANCELLED' || status === 'EXPIRED') return [];
  const declaredRaw = parse(session.submittedJson).declared;
  const declared = declaredRaw && typeof declaredRaw === 'object' ? declaredRaw as Record<string, unknown> : {};
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const notices: CounterStripNotice[] = [];
  const running = status === 'PENDING' || status === 'IN_PROGRESS';
  // 🔴 PC の受付行は display を持たない —— 後端が明示する道を先に読む（#729）
  const route = session.idExitRoute ?? display.idExitRoute;
  if (running && route === 'CUSTOMER_INPUT' && !session.signedAt && text(declared.name) === '') {
    notices.push({ kind: 'NAME_PENDING' });
  }
  /* ③ T3b: 客の「証明書がない」。道をまだ選んでいない・証件が<b>読めていない</b>・未署名の間だけ。客は待っているので先頭（区の主釦の字）。
     🔴 「預かりが在る」では消さない —— 客は一度置いて読めなかった頁で押す（その時点で預かりは結ばれている・本番 10-17）。
     印（idDocumentRead）の無い古い後端は今までどおり「預かり在り＝読めた」と見る */
  const noIdPressed = session.idExitRequestedAt ?? (typeof display.idExitRequestedAt === 'string' ? display.idExitRequestedAt : null);
  const documentRead = session.idDocumentRead ?? session.intakeId != null;
  if (running && noIdPressed && !route && !documentRead && !session.signedAt) {
    notices.unshift({ kind: 'ID_EXIT_REQUESTED' });
  }
  /* 🔴 署名し直し中（D 草稿 ①）: 無効化の印（受付行の派生欄・PC は display を持たない）があり、まだ署名が無く、伝票へ結ばれていない。
     操作員が動く知らせ（証件なし・電話住所の放行・氏名の目視）より後ろ —— それらは下で先頭へ割り込む */
  if (running && session.signatureRevision?.voidedAt && !session.signedAt && session.slipId == null) {
    notices.unshift({ kind: 'RESIGNING' });
  }
  /* B2（大王 2026-10-10／10-11）の「名前と署名だけ・証件は読みません」の知らせは<b>止めた</b>（大王 2026-10-12 生産事故：
     「新客户没有姓名，不要让他手输，都要扫描才有」）。平板は NAME_SIGN でも先に証件を読む（#764）ので、PC だけ「読みません」と言うと逆になる */
  /* 🔴 本人確認が要る便で、平板の確認頁が電話・住所の空で止まっている（平板が自動保存の写しに `contactPending` を載せる）→ 放行の口。
     平板の自前の判断（主档の住所・放行済み）を通った欄だけが来る。PC は空欄を見て当て推量しない —— 客が打っている最中に毎回鳴らさない。
     いちばん前に置く（区の主釦の字は先頭の知らせ） */
  const waiver = session.contactWaiver ?? null;
  const strict = session.identityCheck !== 'NAME_SIGN' && session.mode !== 'SALE' && session.receptionMode !== 'CORPORATE_QUICK';
  const beforeSign = !session.signedAt && !['SIGNATURE', 'DETAILS', 'DONE'].includes(session.step ?? '');
  const flagged = Array.isArray(declared.contactPending) ? declared.contactPending : [];
  const declaredName = text(declared.name);
  // 平板・サーバーと同じ口径（異体字・空白は同じと見る）で「申告の氏名＝係員が目視で確かめた氏名」か
  const declaredKey = foldCounterName(declaredName);
  const eyeChecked = declaredKey !== '' && text(waiver?.name?.at) !== '' && foldCounterName(text(waiver?.name?.name)) === declaredKey;
  if (running && strict && beforeSign) {
    const pending = (['phone', 'address'] as const).filter(f => flagged.includes(f) && text(declared[f]) === '' && !waiver?.[f]);
    if (pending.length > 0) notices.unshift({ kind: 'CONTACT_PENDING', fields: [...pending] });
    // 氏名はいちばん上の欄なので、知らせも先頭（電話・住所より前）
    if (flagged.includes('name') && declaredName !== '' && !eyeChecked) notices.unshift({ kind: 'NAME_NOT_ID', name: declaredName });
  }
  if (running && eyeChecked) notices.push({ kind: 'NAME_EYE_CHECKED', by: text(waiver?.name?.by) });
  /* 🔴 放行の印があっても、客が後でその欄を書いた（申告に電話がある）なら「放行済み」とは言わない ——
     申告に放行は写らない（サーバーは書いた欄の印を捨てる）のに「電話は『なし』で放行済み」と出て、電話を受け取っていないように見えた */
  const released = (['phone', 'address'] as const).filter(f => Boolean(waiver?.[f]) && text(declared[f]) === '');
  if (running && released.length > 0) {
    notices.push({ kind: 'CONTACT_RELEASED', fields: [...released], by: text(waiver?.[released[0]!]?.by) });
  }
  const skippedRaw = declared.skipped && typeof declared.skipped === 'object' ? declared.skipped as Record<string, unknown> : {};
  // 放行した欄は「客がとばした」とは言わない（上の CONTACT_RELEASED が言う）
  const skippedFields = (['address', 'phone'] as const).filter(f => text(skippedRaw[f]) !== '' && text(declared[f]) === '' && !waiver?.[f]);
  if (skippedFields.length > 0 && declared.party !== 'CORPORATE') notices.push({ kind: 'SKIPPED', fields: [...skippedFields] });
  const edited = declared.edited && typeof declared.edited === 'object' ? declared.edited as Record<string, unknown> : {};
  const address = text(declared.address);
  if (context.masterAddressBlank && address !== '' && edited.address === true && declared.party !== 'CORPORATE') {
    notices.push({ kind: 'ADDRESS_WRITTEN', address });
  }
  if (declared.invoiceAnswer === 'DENIED') notices.push({ kind: 'INVOICE_DENIED' });
  return notices;
}
